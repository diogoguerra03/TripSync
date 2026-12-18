#!/usr/bin/env python3
"""Scans every layer of a `docker save` archive for files that must not be in the backend image.

    docker save IMAGE -o image.tar && python3 deploy/scripts/image-file-scan.py image.tar

Exit status 0: nothing found (public CA certificates that ship with the runtime base image are reported as INFO only).
Exit status 1: a violation. Exit status 2: unusable input.

What it covers (every layer, so a file that was added and then deleted in a later layer is still found):
  * file NAMES: .env / .env.*, *.key, *.p12, *.pfx, *.jks, *.keystore, id_rsa*, id_ed25519*, and *.pem / *.crt / *.cer;
  * CONTENT of every regular TEXT file up to 2 MB (binaries such as shared libraries only contain the PEM header as a string constant): a PEM private key block, or a few high-signal credential formats.
What it does NOT cover: secrets inside binary files or compressed archives (the application jar is deflated, its layers hold the extracted
classes), secrets with no recognisable format, and the build context outside the image (that is .dockerignore's job).

Public CA certificates: a certificate file is accepted only if (a) its exact path is in PUBLIC_CA_FILES, or it is a file of the
system trust store (etc/ssl/certs, usr/share/ca-certificates/mozilla) of the pinned runtime base image
(eclipse-temurin:21-jre-alpine, verified directly from its layers), and (b) it holds nothing but CERTIFICATE blocks (a symlink
must point inside the trust store). Any other certificate or key file, any private key block anywhere, a non-certificate in
the trust store and a certificate in any other directory are violations.
"""
import io
import json
import posixpath
import re
import sys
import tarfile

# Exact paths, as reported by the first remote run (GitHub Actions, 2026-12-18), of public trust material in the base image.
PUBLIC_CA_FILES = {
    "usr/share/gnupg/sks-keyservers.netCA.pem",  # gnupg's keyserver pool CA (a public certificate)
    "etc/ssl1.1/cert.pem",                       # OpenSSL 1.1 compatibility path of the system CA bundle
}
# A symlink in PUBLIC_CA_FILES is fine when it points at the system CA bundle.
CA_BUNDLE_TARGETS = ("ca-certificates.crt", "cert.pem")  # a bundle under /etc/ssl or /etc/ssl1.1
# The system trust store of the base image (Mozilla roots): checked file by file, not exempted as a directory. A regular file
# there must contain nothing but CERTIFICATE blocks, a symlink must point inside the trust store.
TRUST_STORE = re.compile(r"^(etc/ssl/cert\.pem|etc/ssl/certs/[^/]+\.(crt|pem)|usr/share/ca-certificates/mozilla/[^/]+\.crt)$")
TRUST_STORE_TARGET = re.compile(r"^(etc/ssl/|etc/ssl1\.1/|usr/share/ca-certificates/mozilla/)")

NAME_RULES = [
    (re.compile(r"(^|/)\.env($|\.)"), "environment file"),
    (re.compile(r"\.(key|p12|pfx|jks|keystore)$"), "key or keystore file"),
    (re.compile(r"(^|/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$"), "SSH key"),
    (re.compile(r"\.(pem|crt|cer)$"), "certificate or key file"),
]
CONTENT_RULES = [
    (re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"), "PEM private key block"),
    (re.compile(rb"xkeysib-[A-Za-z0-9]{20,}"), "Brevo API key"),
    (re.compile(rb"sb_secret_[A-Za-z0-9_-]{16,}"), "Supabase secret key"),
    (re.compile(rb"\bAKIA[0-9A-Z]{16}\b"), "AWS access key id"),
    (re.compile(rb"\bghp_[A-Za-z0-9]{30,}"), "GitHub token"),
]
PEM_BLOCK = re.compile(rb"-----BEGIN ([A-Z0-9 ]+)-----")
MAX_CONTENT = 2 * 1024 * 1024


def norm(path):
    return posixpath.normpath(path.lstrip("./")).lstrip("/")


def layer_names(outer):
    """Layer archive names in image order, for the classic `docker save` layout and the OCI layout."""
    manifest = json.load(outer.extractfile("manifest.json"))
    names = []
    for image in manifest:
        names.extend(image["Layers"])
    return names


def only_certificates(data):
    blocks = set(PEM_BLOCK.findall(data or b""))
    return bool(blocks) and blocks <= {b"CERTIFICATE", b"TRUSTED CERTIFICATE"}


def symlink_target(member, path):
    target = member.linkname
    if not target.startswith("/"):
        target = posixpath.join(posixpath.dirname(path), target)
    return norm(target)


def is_public_ca(member, data):
    """True only for public trust material of the base image: an exact listed path, or a file of the system trust store."""
    path = norm(member.name)
    listed = path in PUBLIC_CA_FILES
    trust_store = bool(TRUST_STORE.match(path))
    if not (listed or trust_store):
        return False
    if member.issym():
        target = symlink_target(member, path)
        return bool(TRUST_STORE_TARGET.match(target)) and (
            posixpath.basename(target) in CA_BUNDLE_TARGETS or bool(TRUST_STORE.match(target)))
    return only_certificates(data)


def scan(archive):
    violations, info = [], []
    with tarfile.open(archive) as outer:
        for layer_index, layer_name in enumerate(layer_names(outer)):
            member_file = outer.extractfile(layer_name)
            with tarfile.open(fileobj=member_file, mode="r:*") as layer:
                for member in layer:
                    if not (member.isfile() or member.issym()):
                        continue
                    path = norm(member.name)
                    base = posixpath.basename(path)
                    if base.startswith(".wh."):  # a deletion marker: the named file existed in an earlier layer
                        path = posixpath.join(posixpath.dirname(path), base[4:])
                    data = None
                    if member.isfile() and member.size <= MAX_CONTENT:
                        data = layer.extractfile(member).read()
                    where = f"layer {layer_index}: /{path}"
                    findings = [why for rule, why in NAME_RULES if rule.search(path)]
                    if data is not None and b"\x00" not in data[:8192]:  # text only: a library may merely contain the PEM header string
                        findings += [why for rule, why in CONTENT_RULES if rule.search(data)]
                    if not findings:
                        continue
                    private = any("private key" in f or "key id" in f or "API key" in f or "secret key" in f or "token" in f
                                  for f in findings)
                    if not private and is_public_ca(member, data):
                        info.append(f"{where} (public CA certificate shipped by the runtime base image)")
                    else:
                        violations.append(f"{where}: {', '.join(sorted(set(findings)))}")
    return violations, info


def main(argv):
    if len(argv) != 2:
        print(__doc__.split("\n\n")[0], file=sys.stderr)
        return 2
    try:
        violations, info = scan(argv[1])
    except (OSError, KeyError, tarfile.TarError, json.JSONDecodeError) as e:
        print(f"cannot read the image archive: {e}", file=sys.stderr)
        return 2
    for line in info:
        print(f"INFO  {line}")
    for line in violations:
        print(f"VIOLATION  {line}")
    if violations:
        return 1
    print(f"image file scan passed ({len(info)} public CA certificate file(s) from the base image)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
