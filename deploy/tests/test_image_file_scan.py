"""Regression tests for deploy/scripts/image-file-scan.py (no Docker needed): run `python3 -m unittest discover deploy/tests`."""
import importlib.util
import io
import json
import os
import tarfile
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("scan", os.path.join(HERE, "..", "scripts", "image-file-scan.py"))
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)

CERT = b"-----BEGIN CERTIFICATE-----\nMIIBsample\n-----END CERTIFICATE-----\n"
# Built from parts so this file itself contains no key block for a scanner to flag.
PRIVATE = b"-----BEGIN " + b"PRIVATE KEY-----\nMIIEvQsample\n-----END " + b"PRIVATE KEY-----\n"


def image(*layers):
    """A docker-save style archive. Each layer is a list of (path, bytes | ('symlink', target))."""
    out = tempfile.NamedTemporaryFile(suffix=".tar", delete=False)
    names = []
    with tarfile.open(out.name, "w") as outer:
        for i, files in enumerate(layers):
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode="w") as layer:
                for path, content in files:
                    info = tarfile.TarInfo(path)
                    if isinstance(content, tuple):
                        info.type, info.linkname = tarfile.SYMTYPE, content[1]
                        layer.addfile(info)
                    else:
                        info.size = len(content)
                        layer.addfile(info, io.BytesIO(content))
            raw = buf.getvalue()
            info = tarfile.TarInfo(f"l{i}/layer.tar")
            info.size = len(raw)
            outer.addfile(info, io.BytesIO(raw))
            names.append(f"l{i}/layer.tar")
        manifest = json.dumps([{"Layers": names}]).encode()
        info = tarfile.TarInfo("manifest.json")
        info.size = len(manifest)
        outer.addfile(info, io.BytesIO(manifest))
    self_path = out.name
    out.close()
    return self_path


class ImageFileScan(unittest.TestCase):
    def run_scan(self, *layers):
        path = image(*layers)
        try:
            return scan.scan(path)
        finally:
            os.unlink(path)

    def test_a_clean_image_passes(self):
        v, i = self.run_scan([("app/app.jar", b"PK\x03\x04"), ("app/config/application.yml", b"a: b\n")])
        self.assertEqual((v, i), ([], []))

    def test_the_two_public_ca_files_of_the_base_image_pass_as_info(self):
        v, i = self.run_scan([("usr/share/gnupg/sks-keyservers.netCA.pem", CERT),
                              ("etc/ssl1.1/cert.pem", ("symlink", "../ssl/certs/ca-certificates.crt"))])
        self.assertEqual(v, [])
        self.assertEqual(len(i), 2)

    def test_the_system_trust_store_of_the_base_image_passes_when_it_holds_only_certificates(self):
        v, i = self.run_scan([("etc/ssl/certs/ca-certificates.crt", CERT),
                              ("usr/share/ca-certificates/mozilla/ISRG_Root_X1.crt", CERT),
                              ("etc/ssl/certs/ca-cert-ISRG_Root_X1.pem", ("symlink", "/usr/share/ca-certificates/mozilla/ISRG_Root_X1.crt")),
                              ("etc/ssl/cert.pem", ("symlink", "certs/ca-certificates.crt"))])
        self.assertEqual(v, [])
        self.assertEqual(len(i), 4)

    def test_the_trust_store_is_not_a_hiding_place(self):
        v, _ = self.run_scan([("etc/ssl/certs/evil.pem", CERT + PRIVATE),
                              ("usr/share/ca-certificates/mozilla/x.crt", b"-----BEGIN RSA " + b"PUBLIC KEY-----\nx\n-----END RSA PUBLIC KEY-----\n"),
                              ("etc/ssl/certs/link.pem", ("symlink", "/app/secrets/server.key")),
                              ("etc/ssl/other/ca.pem", CERT)])
        self.assertEqual(len(v), 4)

    def test_the_same_certificate_anywhere_else_is_a_violation(self):
        v, _ = self.run_scan([("app/extra-ca.pem", CERT)])
        self.assertEqual(len(v), 1)

    def test_an_allowed_path_holding_a_private_key_is_a_violation(self):
        v, _ = self.run_scan([("usr/share/gnupg/sks-keyservers.netCA.pem", CERT + PRIVATE)])
        self.assertEqual(len(v), 1)

    def test_an_allowed_path_holding_other_pem_blocks_is_a_violation(self):
        v, _ = self.run_scan([("etc/ssl1.1/cert.pem", b"-----BEGIN RSA " + b"PUBLIC KEY-----\nx\n-----END RSA PUBLIC KEY-----\n")])
        self.assertEqual(len(v), 1)

    def test_a_symlink_on_an_allowed_path_to_something_else_is_a_violation(self):
        v, _ = self.run_scan([("etc/ssl1.1/cert.pem", ("symlink", "/app/secrets/server.key"))])
        self.assertEqual(len(v), 1)

    def test_private_keys_are_found_by_name_and_by_content(self):
        v, _ = self.run_scan([("app/server.key", PRIVATE), ("app/innocent.txt", PRIVATE)])
        self.assertEqual(len(v), 2)

    def test_env_files_and_keystores_are_found_but_the_example_is_not_exempt_by_accident(self):
        v, _ = self.run_scan([("app/.env", b"X=1\n"), ("app/.env.production", b"X=1\n"), ("app/keystore.p12", b"\x00"),
                              ("app/id_rsa", b"x")])
        self.assertEqual(len(v), 4)

    def test_a_credential_is_found_in_a_text_file(self):
        v, _ = self.run_scan([("app/notes.txt", b"key=xkeysib-" + b"a" * 30)])
        self.assertEqual(len(v), 1)

    def test_a_binary_that_merely_mentions_the_pem_header_is_not_a_key(self):
        v, _ = self.run_scan([("usr/lib/libgnutls.so.30", b"\x7fELF\x00\x00" + PRIVATE)])
        self.assertEqual(v, [])

    def test_a_file_deleted_in_a_later_layer_is_still_found(self):
        v, _ = self.run_scan([("app/.env", b"X=1\n")], [("app/.wh..env", b"")])
        self.assertTrue(any("layer 0" in line for line in v))

    def test_an_unreadable_archive_is_not_a_pass(self):
        with tempfile.NamedTemporaryFile(suffix=".tar", delete=False) as f:
            f.write(b"not a tar")
        try:
            self.assertEqual(scan.main(["x", f.name]), 2)
        finally:
            os.unlink(f.name)


if __name__ == "__main__":
    unittest.main()
