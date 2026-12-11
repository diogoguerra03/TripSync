package com.tripsync.places.experiment;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;

/**
 * THE COMMAND LINE of the bounded retrieval experiment (Phase 12.3C.1C). It is a program of the test tree, not part of
 * the application, and it is a DRY RUN unless {@code --live} is given with every safeguard of
 * {@link ExperimentRunner}. Exact usage is in {@code docs/live-validation-12.3B.md}. Nothing here has been run live.
 *
 * <pre>
 *   --out DIR --centres DIR                         dry run: the plan, the checks, no key, no network
 *   --status --out DIR                              what a directory holds
 *   --live --phase N --out DIR --centres DIR --measured-remaining R --read-at ISO [--dashboard-shows-no-usage-today]
 *   --confirm-phase N --used-before U --used-after V --out DIR      record the dashboard's consumption of a phase
 *   --live --recover-timeout --phase 1 --out DIR --centres DIR --measured-remaining R --read-at ISO
 *        --original-remaining R0 --original-read-at ISO0           ONE explicitly authorised recovery after a timeout
 * </pre>
 */
public final class RetrievalExperiment {

    private RetrievalExperiment() {
    }

    public static void main(String[] args) throws Exception {
        boolean live = false;
        boolean status = false;
        boolean noUsage = false;
        boolean recover = false;
        Integer originalRemaining = null;
        Instant originalReadAt = null;
        int phase = 0;
        int confirm = 0;
        Integer remaining = null;
        Integer before = null;
        Integer after = null;
        Instant readAt = null;
        Path out = null;
        Path centres = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--live" -> live = true;
                case "--status" -> status = true;
                case "--recover-timeout" -> recover = true;
                case "--original-remaining" -> originalRemaining = Integer.parseInt(args[++i]);
                case "--original-read-at" -> originalReadAt = Instant.parse(args[++i]);
                case "--dashboard-shows-no-usage-today" -> noUsage = true;
                case "--phase" -> phase = Integer.parseInt(args[++i]);
                case "--confirm-phase" -> confirm = Integer.parseInt(args[++i]);
                case "--measured-remaining" -> remaining = Integer.parseInt(args[++i]);
                case "--used-before" -> before = Integer.parseInt(args[++i]);
                case "--used-after" -> after = Integer.parseInt(args[++i]);
                case "--read-at" -> readAt = Instant.parse(args[++i]);
                case "--out" -> out = Path.of(args[++i]);
                case "--centres" -> centres = Path.of(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        if (out == null) {
            throw new IllegalArgumentException("--out is required");
        }
        try {
            if (status) {
                System.out.print(ExperimentRunner.status(out));
            } else if (confirm > 0) {
                ExperimentRunner.confirmPhase(out, confirm, before == null ? -1 : before, after == null ? -1 : after,
                        Clock.systemUTC());
                System.out.println("phase " + confirm + " confirmed");
            } else if (recover && !live) {
                throw new IllegalArgumentException("--recover-timeout is a live action: it needs --live too.");
            } else if (!live) {
                if (centres == null) {
                    throw new IllegalArgumentException("--centres is required");
                }
                Map<String, ExperimentRunner.Centre> loaded = ExperimentRunner.loadCentres(centres);
                System.out.print(ExperimentRunner.plan(loaded));
            } else {
                Path root = Path.of("").toAbsolutePath().normalize();
                while (root.getParent() != null && !Files.exists(root.resolve(".git"))) {
                    root = root.getParent();
                }
                ExperimentRunner.Config config = new ExperimentRunner.Config(
                        System.getenv(ExperimentRunner.APPROVAL_VARIABLE), System.getenv(ExperimentRunner.KEY_VARIABLE), out,
                        root, centres, Duration.ofMillis(1_100), ExperimentRunner.PLACES, phase, remaining, readAt, noUsage,
                        Clock.systemUTC());
                if (centres == null) {
                    throw new IllegalArgumentException("--centres is required");
                }
                ExperimentTransport transport = new ExperimentTransport.Http(ExperimentRunner.EXPERIMENT_DEADLINE);
                ExperimentRunner.Result result;
                if (recover) {
                    if (originalRemaining == null || originalReadAt == null) {
                        throw new IllegalArgumentException("--original-remaining and --original-read-at (the dashboard "
                                + "reading taken before the original run) are required.");
                    }
                    result = ExperimentRunner.recoverAfterTimeout(config,
                            System.getenv(ExperimentRunner.RECOVERY_VARIABLE), originalRemaining, originalReadAt, transport,
                            Thread::sleep);
                } else {
                    result = ExperimentRunner.runPhase(config, transport, Thread::sleep);
                }
                System.out.println("requests=" + result.requests() + " credits=" + result.creditsMin() + ".."
                        + result.creditsMax() + " stop=" + result.stopReason() + " executed=" + result.phaseExecuted());
                if (result.phaseExecuted()) {
                    System.out.println("Now read the dashboard and run --confirm-phase " + phase + " before the next phase.");
                }
            }
        } catch (IllegalArgumentException | IllegalStateException e) {
            System.err.println(e.getMessage());
            System.exit(3);
        }
    }
}
