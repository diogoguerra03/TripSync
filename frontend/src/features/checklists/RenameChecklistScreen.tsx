import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CHECKLIST_TITLE_MAX, type ChecklistDto } from '@/api/checklists';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { deletedWhileEditing } from '@/features/realtime/messages';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { normalizeLine } from '@/features/trips/validation';
import { spacing } from '@/theme';

import {
  DialogMessage,
  leaveChecklistDialog,
  useDialogParams,
  useForgetWhenLost,
} from './DialogShell';
import { renameChecklistHref } from './hrefs';
import { titleProblem } from './logic';
import { describeChecklistError, SAVE_UNCERTAIN } from './messages';
import { useChecklists } from './useChecklists';
import { useChecklistWrites } from './useChecklistWrites';

function RenameForm({
  tripId,
  first,
  latest,
  gone,
  onLost,
}: {
  tripId: string;
  /** The checklist as it was when the dialog opened. */
  first: ChecklistDto;
  /** As last read. */
  latest: ChecklistDto | undefined;
  gone: boolean;
  onLost: () => void;
}) {
  const toast = useToast();
  const writes = useChecklistWrites(tripId);
  const guard = useDiscardGuard(
    { title: 'Discard changes?', description: 'The checklist keeps its title.' },
    { returnTo: renameChecklistHref(tripId, first.id) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  /** What the field is based on: the version a save is checked against. */
  const [base, setBase] = useState({ title: first.title, version: first.version });
  const [title, setTitle] = useState(first.title);
  const [changedTo, setChangedTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** The user asked for the newer title, or a refusal calls for it. */
  const [follow, setFollow] = useState(false);
  const newer = latest !== undefined && latest.version > base.version;
  // A newer title is only taken when asked for: an untouched field follows, typed text stays.
  if (!saving && !done && follow && latest && newer) {
    setFollow(false);
    if (title === base.title) setTitle(latest.title);
    else setChangedTo(latest.title);
    setBase({ title: latest.title, version: latest.version });
  }

  const dirty = !done && title !== base.title;
  useEffect(() => {
    setDirty(dirty && !gone);
  }, [dirty, gone, setDirty]);

  const close = () => void guard.requestClose(() => leaveChecklistDialog(tripId));

  function finish(name: string) {
    setDone(true);
    guard.bypassGuard();
    if (guard.navigation.isFocused()) leaveChecklistDialog(tripId);
    toast.success('Checklist renamed', { description: name });
  }

  async function save() {
    if (running.current || gone) return;
    const problem = titleProblem(title, CHECKLIST_TITLE_MAX);
    if (problem) {
      setError(problem);
      return;
    }
    const name = normalizeLine(title);
    if (name === base.title) {
      close();
      return;
    }
    running.current = true;
    setError(null);
    setNotice(null);
    setChangedTo(null);
    setSaving(true);
    setGuardSaving(true);
    const outcome = await writes.renameList(first.id, { version: base.version, title: name });
    running.current = false;
    if (!mounted.current) {
      if (outcome.kind === 'uncertain') toast.warning(SAVE_UNCERTAIN);
      else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
        toast.error(describeChecklistError(outcome.error));
      }
      return;
    }
    setSaving(false);
    setGuardSaving(false);
    if (outcome.kind === 'done') finish(name);
    else if (outcome.kind === 'uncertain') {
      const now = outcome.latest?.find((l) => l.id === first.id);
      if (now?.title === name) finish(name);
      else {
        // Only when theirs is known to be newer: a flag left set would take a later change unasked.
        if (now && now.version > base.version) setFollow(true);
        setNotice(SAVE_UNCERTAIN);
      }
    } else if (outcome.kind === 'unavailable') onLost();
    // Renamed meanwhile: the field's own notice says so.
    else if (
      outcome.kind === 'failed' &&
      (outcome.latest?.find((l) => l.id === first.id)?.version ?? 0) > base.version
    ) {
      setFollow(true);
    } else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
      setNotice(describeChecklistError(outcome.error));
    }
  }

  return (
    <ModalSheet
      title="Rename checklist"
      onClose={close}
      closeDisabled={saving}
      compactFooter
      compactHeader
      footer={
        <FormActions
          cancel={<Button label="Cancel" variant="secondary" onPress={close} inactive={saving} />}
          primary={
            <Button label="Save" onPress={() => void save()} loading={saving} inactive={gone} />
          }
        />
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {gone ? <Banner tone="error" message={deletedWhileEditing('checklist')} /> : null}
        {newer && !follow && !saving && !done && !gone ? (
          <Banner
            tone="warning"
            message="Someone else renamed this checklist."
            compact
            announce
            action={
              <Button label="Show changes" variant="secondary" onPress={() => setFollow(true)} />
            }
          />
        ) : null}
        {changedTo !== null ? (
          <Banner
            tone="info"
            message={`Someone else renamed it to "${changedTo}". Saving replaces that.`}
            announce
          />
        ) : null}
        <TextField
          label="Checklist title"
          value={title}
          onChangeText={(next) => {
            setTitle(next);
            setError(null);
          }}
          error={error}
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={() => void save()}
        />
      </View>
    </ModalSheet>
  );
}

function Rename({
  tripId,
  listId,
  userId,
}: {
  tripId: string;
  listId: string;
  userId: string | null;
}) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useChecklists(tripId, { enabled: focused && !writeLost });
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, userId, lost);
  const current = result.checklists?.find((l) => l.id === listId);
  const [shown, setShown] = useState(current);
  if (!shown && current) setShown(current);

  if (lost) return <DialogMessage title="Rename checklist" tripId={tripId} lost />;
  if (shown) {
    return (
      <RenameForm
        tripId={tripId}
        first={shown}
        latest={current}
        gone={result.verified && !current}
        onLost={() => setWriteLost(true)}
      />
    );
  }
  return (
    <DialogMessage title="Rename checklist" tripId={tripId} lost={false}>
      {result.verified ? (
        <EmptyState
          title="Checklist not found"
          description="It may have been deleted by another member."
        />
      ) : result.failed || result.refreshFailed ? (
        <LoadError
          title="Could not load this checklist"
          description="Check your connection and try again."
          onRetry={result.refetch}
        />
      ) : (
        <EmptyState loading title="Loading checklist" />
      )}
    </DialogMessage>
  );
}

export function RenameChecklistScreen() {
  useLockTabBar();
  useCoverTabBar();
  const { tripId, listId } = useDialogParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <Rename key={`${userId}:${tripId}:${listId}`} tripId={tripId} listId={listId} userId={userId} />
  );
}

const styles = StyleSheet.create({ body: { gap: spacing.md } });
