#!/usr/bin/env python3
"""The formal and candidate path share exact binary staging, not two packagers."""
import hashlib
import errno
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('blog_stager', ROOT / 'src/operations/stage-package.py')
stager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stager)


class Staging(unittest.TestCase):
    def test_publication_rolls_back_archive_if_checksum_already_exists(self):
        publisher = ROOT / 'src/tools/packaging/publish_package.py'
        with tempfile.TemporaryDirectory() as temporary:
            work = Path(temporary)
            source, output = work / 'staged', work / 'published'
            source.mkdir()
            output.mkdir()
            (source / 'archive.tar.gz').write_bytes(b'archive')
            (source / 'SHA256SUMS').write_bytes(b'new checksum')
            (output / 'SHA256SUMS').write_bytes(b'previous checksum')
            invocation = [sys.executable, '-I', '-B', publisher, source, output, 'archive.tar.gz']
            result = subprocess.run(invocation, capture_output=True, check=False, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(output.iterdir()), [output / 'SHA256SUMS'])
            self.assertEqual((output / 'SHA256SUMS').read_bytes(), b'previous checksum')

            (output / 'SHA256SUMS').unlink()
            subprocess.run(invocation, check=True, timeout=10)
            self.assertEqual((output / 'archive.tar.gz').read_bytes(), b'archive')
            self.assertEqual((output / 'SHA256SUMS').read_bytes(), b'new checksum')

    def test_release_rejects_multiple_output_directories_before_building(self):
        script = ROOT / 'src/operations/package-linux-x86_64.sh'
        with tempfile.TemporaryDirectory() as temporary:
            for arguments in (('--output-dir', temporary, '--output-dir', temporary),
                              (temporary, '--output-dir', temporary)):
                with self.subTest(arguments=arguments):
                    result = subprocess.run(['bash', script, *arguments], capture_output=True,
                                            text=True, check=False, timeout=10)
                    self.assertEqual(result.returncode, 2, result.stderr)
                    self.assertEqual(list(Path(temporary).iterdir()), [])

    def test_release_installs_locked_web_dependencies_before_building_the_snapshot(self):
        script = (ROOT / 'src/operations/package-linux-x86_64.sh').read_text()
        start = script.index('mkdir -m 0700 "$work/metadata"')
        end = script.index('\nserver_binary=', start)
        build = script[start:end]
        setup = script[:script.index('source_root=')] + '''
work=$1
source_root="$work/private source"
source_revision=fixture
npm() {
  [[ "$#" = 6 && "$1" = --prefix && "$2" = "$source_root/src/web" &&
     "$3" = ci && "$4" = --offline && "$5" = --no-audit && "$6" = --no-fund ]]
  [[ -f "$2/package-lock.json" ]]
  [[ "$NPM_STATUS" = 0 ]] || return "$NPM_STATUS"
  mkdir "$2/node_modules"
}
cargo() {
  [[ -d "$source_root/src/web/node_modules" ]]
  touch "$work/built"
}
'''
        with tempfile.TemporaryDirectory() as temporary:
            for status in (0, 17):
                with self.subTest(status=status):
                    work = Path(temporary) / str(status)
                    web = work / 'private source/src/web'
                    web.mkdir(parents=True)
                    lock = web / 'package-lock.json'
                    lock.write_text('{}\n')
                    result = subprocess.run(
                        ['bash', '-c', setup + build, 'fixture', work],
                        env={**os.environ, 'NPM_STATUS': str(status)},
                        capture_output=True, text=True, check=False, timeout=10,
                    )
                    self.assertEqual(result.returncode, status, result.stderr)
                    self.assertEqual((work / 'built').exists(), status == 0)
                    self.assertEqual(lock.read_text(), '{}\n')

    def test_release_source_archive_compares_exact_git_blob_bytes(self):
        script = (ROOT / 'src/operations/package-linux-x86_64.sh').read_text()
        archive_start = script.index('git -C "$original_source" archive ')
        archive_end = script.index('\nSOURCE\n', archive_start) + len('\nSOURCE\n')
        pipeline = script[archive_start:archive_end]
        verifier = pipeline.split("<<'SOURCE'\n", 1)[1].split('\nSOURCE\n', 1)[0]
        with tempfile.TemporaryDirectory() as temporary:
            work = Path(temporary)
            repository = work / 'repository'
            repository.mkdir()

            def git(*args):
                return subprocess.check_output(['git', '-C', repository, *args])

            git('init', '--quiet')
            (repository / 'empty').touch()
            runner = repository / 'runner'
            payload = b'\x00data\nwith\nnewlines'
            runner.write_bytes(payload)
            runner.chmod(0o755)
            git('-c', 'core.filemode=true', 'add', 'empty', 'runner')
            git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                'commit', '--quiet', '-m', 'Source fixture')
            archive = work / 'source.tar'
            git('archive', '--output', archive, 'HEAD')

            def extract(destination):
                with archive.open('rb') as stream:
                    descriptor = stream.fileno()
                    return subprocess.run(
                        [sys.executable, '-I', '-B', '-', repository, 'HEAD', str(descriptor), destination],
                        input=verifier, pass_fds=(descriptor,), text=True, capture_output=True,
                        check=False, timeout=10,
                    )

            destination = work / 'verified'
            result = extract(destination)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((destination / 'empty').read_bytes(), b'')
            self.assertEqual((destination / 'runner').read_bytes(), payload)
            self.assertEqual((destination / 'runner').stat().st_mode & 0o777, 0o755)

            for name, git_override, status in (
                ('pipe', '', 0),
                ('failed-producer', 'git() { command git "$@"; return 17; }\n', 17),
            ):
                with self.subTest(name=name):
                    destination = work / name
                    (destination / 'source').mkdir(parents=True)
                    run = (script[:script.index('source_root=')]
                           + 'original_source=$1\nwork=$2\nsource_revision=HEAD\n'
                           + git_override + pipeline + 'printf "continued\\n"\n')
                    result = subprocess.run(['bash', '-c', run, 'fixture', repository, destination],
                                            text=True, capture_output=True, check=False, timeout=10)
                    self.assertEqual(result.returncode, status, result.stderr)
                    self.assertEqual(result.stdout, '' if status else 'continued\n')
                    self.assertEqual((destination / 'source/runner').read_bytes(), payload)

            with tarfile.open(archive, 'r:') as source:
                cutoff = source.getmember('runner').offset_data + len(payload) - 1
            archive.write_bytes(archive.read_bytes()[:cutoff])
            result = extract(work / 'truncated')
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((work / 'truncated/runner').exists())

            runner.write_bytes(payload.replace(b'data', b'edit'))
            with tarfile.open(archive, 'w') as tampered:
                tampered.add(repository / 'empty', 'empty')
                tampered.add(runner, 'runner')
            result = extract(work / 'tampered')
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Source archive bytes differ from the commit', result.stderr)
            self.assertFalse((work / 'tampered/runner').exists())

    def test_receipt_and_staged_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            binary, destination = root / 'server', root / 'staged'
            binary.write_bytes(b'owned binary fixture')
            receipt = b'{"binary_sha256":"fixture"}'

            def verify(arguments):
                self.assertEqual(arguments[arguments.index('--binary') + 1], str(destination / 'bin/blog'))
                self.assertEqual(arguments[arguments.index('--receipt') + 1],
                                 str(destination / 'share/build/server.blog-assets.json'))
                binary.write_bytes(b'replaced during verification')
                self.assertEqual((destination / 'bin/blog').read_bytes(), b'owned binary fixture')
                self.assertEqual((destination / 'share/build/server.blog-assets.json').read_bytes(), receipt)

            with patch.object(stager, 'command', side_effect=verify):
                stager.stage_verified_server(binary, receipt, destination)
                with self.assertRaises(FileExistsError):
                    stager.stage_verified_server(binary, receipt, destination)
            self.assertEqual((destination / 'bin/blog').stat().st_mode & 0o777, 0o755)

    def test_standalone_manual_links_resolve_inside_the_package(self):
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary)
            stager.stage_documentation(destination, 'a' * 40, source=ROOT)
            self.assertEqual(len(list(destination.rglob('*.md'))), 6)
            for manual in destination.rglob('*.md'):
                for target in re.findall(r'\[[^\]\n]+\]\(([^\s)]+)\)', manual.read_text()):
                    reference = urlsplit(target)
                    if reference.scheme or reference.netloc or not reference.path:
                        continue
                    resolved = (manual.parent / reference.path).resolve()
                    self.assertTrue(resolved.is_relative_to(destination), target)
                    self.assertTrue(resolved.is_file(), f'{manual.name}: {target}')
            first_run = (destination / 'docs/getting-started.md').read_text()
            self.assertIn('https://github.com/isarmg/blog/blob/' + 'a' * 40
                          + '/docs/development.md', first_run)


class PackageIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import sys
        sys.path.insert(0, str(ROOT / 'src/tools/packaging'))
        import package
        cls.package = package

    def fixture(self, root, *, dirty=True, web_assets=None):
        inventory = {'format': 'blog-browser-assets-v1', 'files': [
            {'path': f'assets/{name}', 'sha256': hashlib.sha256(value).hexdigest(),
             'size': len(value), 'content_type': 'text/plain'}
            for name, value in sorted((web_assets or {}).items())
        ]}
        inventory_bytes = json.dumps(inventory, separators=(',', ':')).encode()
        build_identity = dict(format='blog-build-v1', product='blog', version='1.0.1',
                              source_revision='a' * 40, target='x86_64-unknown-linux-gnu',
                              web_assets_sha256=hashlib.sha256(inventory_bytes).hexdigest(),
                              source_dirty=dirty, source_tree_sha256='c' * 64, build_mode='candidate',
                              schema_sha256='d' * 64, core_source_sha256='e' * 64)
        encoded = self.package.canonical_build_identity(build_identity)
        identity_sha256 = hashlib.sha256(encoded).hexdigest()
        binary = b'fixture executable' + encoded + identity_sha256.encode()
        state = dict(contract_version=1, application='blog', application_version='1.0.1',
                     source_revision='a' * 40, schema={'revision': 1, 'sha256': 'd' * 64})
        state_bytes = json.dumps(state).encode()
        identity = dict(product='blog', target='x86_64-unknown-linux-gnu', version='1.0.1',
                        source_revision='a' * 40, state_contract_sha256=hashlib.sha256(state_bytes).hexdigest())
        receipt = dict(format='blog-assets-receipt-v1', binary_sha256=hashlib.sha256(binary).hexdigest(),
                       identity_sha256=identity_sha256, inventory_sha256=build_identity['web_assets_sha256'],
                       identity=build_identity, inventory=inventory)
        contents = {
            'bin/blog': binary, 'libexec/blog-setup': binary,
            'libexec/package.py': b'fixture', 'libexec/install.py': b'fixture',
            'libexec/maintenance.py': b'fixture', 'install.sh': b'fixture', 'maintenance.sh': b'fixture',
            'share/config/config.json.example': b'{}',
            'share/build/blog-identity.json': json.dumps(identity).encode(),
            'share/build/blog-build-identity.json': encoded,
            'share/build/server.blog-assets.json': json.dumps(receipt).encode(),
            'share/build/blog-schema.json': json.dumps(dict(application='blog', application_version='blog-db-v1',
                                                          schema_revision=1, schema_sha256='d' * 64)).encode(),
            'share/build/blog-state-contract.json': state_bytes,
            'share/build/blog-browser-assets.json': inventory_bytes,
            'share/build/contracts/install.json': b'{}', 'share/build/frontend.json': b'{}',
        }
        for name, value in contents.items():
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(value)
            path.chmod(0o644)
        # Package directory modes are a contract, independent of the caller's umask.
        for directory in root.rglob("*"):
            if directory.is_dir():
                directory.chmod(0o755)
        self.package.write_manifest(root, identity, 'candidate', build_identity['source_tree_sha256'], dirty)

    def test_content_mode_extra_file_and_links_fail_closed(self):
        import os
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            payload = root / 'bin/blog'
            original = payload.read_bytes()
            payload.write_bytes(b'altered')
            with self.assertRaises(ValueError):
                self.package.verify(root)
            payload.write_bytes(original)
            payload.chmod(0o755)
            with self.assertRaises(ValueError):
                self.package.verify(root)
            payload.chmod(0o644)
            extra = root / 'libexec/unmanifested.py'
            extra.write_bytes(b'not in manifest')
            with self.assertRaises(ValueError):
                self.package.verify(root)
            extra.unlink()
            linked = root / 'linked-copy'
            os.link(payload, linked)
            with self.assertRaises(ValueError):
                self.package.verify(root)
            linked.unlink()
            payload.unlink()
            payload.symlink_to('/etc/passwd')
            with self.assertRaises(ValueError):
                self.package.verify(root)

    def test_streamed_digest_checks_size_and_file_stability(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'payload'
            path.touch()
            self.assertEqual(self.package.digest_regular(path, 0), (0, hashlib.sha256(b'').hexdigest()))
            payload = b'package payload\x00\xff' * 70_000
            maximum = len(payload)
            path.write_bytes(payload)
            self.assertEqual(self.package.digest_regular(path, maximum), (maximum, hashlib.sha256(payload).hexdigest()))
            with self.assertRaisesRegex(ValueError, 'a stable single-link regular file is required'):
                self.package.digest_regular(path, maximum - 1)

            for mutation in ('grow', 'truncate'):
                with self.subTest(mutation=mutation):
                    path.write_bytes(payload)
                    digest = hashlib.sha256()

                    def update(block):
                        digest.update(block)
                        if mutation == 'grow':
                            with path.open('ab') as writer:
                                writer.write(b'\x00')
                        else:
                            os.truncate(path, 0)

                    changing = SimpleNamespace(update=update, hexdigest=digest.hexdigest)
                    with patch.object(self.package.hashlib, 'sha256', return_value=changing):
                        with self.assertRaisesRegex(ValueError, 'file changed while reading or exceeded its bound'):
                            self.package.digest_regular(path, maximum)

    def test_mutable_state_is_not_payload_but_immutable_additions_are(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            (root / 'state').mkdir(mode=0o700)
            (root / 'state/site.sqlite').write_bytes(b'private state')
            self.package.verify(root)
            (root / 'share/extra-directory').mkdir(mode=0o700)
            with self.assertRaises(ValueError):
                self.package.verify(root)

    def test_dirty_source_cannot_be_published_as_formal_release(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            manifest = self.package.verify(root)
            with self.assertRaises(ValueError):
                self.package.write_manifest(root, manifest['identity'], 'release', 'b' * 64, True)

    def test_candidate_cannot_be_relabelled_release_by_manifest_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root, dirty=False)
            manifest = self.package.verify(root)
            with self.assertRaises(ValueError):
                self.package.write_manifest(root, manifest['identity'], 'release',
                                            manifest['source_tree_sha256'], False)

    def test_packaged_build_identity_must_be_valid_and_canonical(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            manifest = self.package.verify(root)
            path = root / 'share/build/blog-build-identity.json'
            identity = json.loads(path.read_bytes())
            for altered, error in (
                (json.dumps(identity, indent=2), 'packaged build identity must use its compiled canonical JSON'),
                (json.dumps({**identity, 'extra': True}), 'unexpected compiled Blog identity fields'),
                (json.dumps({**identity, 'core_source_sha256': 'invalid'}), 'invalid compiled Blog identity digest'),
            ):
                with self.subTest(error=error):
                    path.write_text(altered)
                    with self.assertRaisesRegex(ValueError, error):
                        self.package.verify_build_material(root, manifest)

    def test_each_executable_must_embed_the_identity_bytes_and_digest(self):
        for executable in ('bin/blog', 'libexec/blog-setup'):
            for missing in ('bytes', 'digest'):
                with self.subTest(executable=executable, missing=missing), tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary)
                    self.fixture(root)
                    manifest = self.package.verify(root)
                    material = root / 'share/build'
                    encoded = (material / 'blog-build-identity.json').read_bytes()
                    digest = hashlib.sha256(encoded).hexdigest().encode('ascii')
                    remaining = digest if missing == 'bytes' else encoded
                    (root / executable).write_bytes(remaining)
                    if executable == 'bin/blog':
                        receipt_path = material / 'server.blog-assets.json'
                        receipt = json.loads(receipt_path.read_bytes())
                        receipt['binary_sha256'] = hashlib.sha256(remaining).hexdigest()
                        receipt_path.write_text(json.dumps(receipt))
                    with self.assertRaisesRegex(ValueError, 'executable does not contain the exact compiled Blog identity and digest'):
                        self.package.verify_build_material(root, manifest)

    def test_setup_is_read_after_server_checksum_and_before_identity_errors(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            manifest = self.package.verify(root)
            (root / 'libexec/blog-setup').unlink()
            payload = b'without embedded identity'
            (root / 'bin/blog').write_bytes(payload)
            with self.assertRaisesRegex(ValueError, 'packaged server differs from its build receipt'):
                self.package.verify_build_material(root, manifest)

            receipt_path = root / 'share/build/server.blog-assets.json'
            receipt = json.loads(receipt_path.read_bytes())
            receipt['binary_sha256'] = hashlib.sha256(payload).hexdigest()
            receipt_path.write_text(json.dumps(receipt))
            with self.assertRaises(FileNotFoundError) as missing:
                self.package.verify_build_material(root, manifest)
            self.assertEqual(missing.exception.filename, 'blog-setup')

    def test_receipt_must_report_the_compiled_identity_digest(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            manifest = self.package.verify(root)
            receipt_path = root / 'share/build/server.blog-assets.json'
            receipt = json.loads(receipt_path.read_bytes())
            receipt['identity_sha256'] = '0' * 64
            receipt_path.write_text(json.dumps(receipt))
            with self.assertRaisesRegex(ValueError, 'executable does not contain the exact compiled Blog identity and digest'):
                self.package.verify_build_material(root, manifest)

    def test_rewritten_receipt_and_manifest_cannot_relabel_the_actual_candidate(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root, dirty=False)
            manifest = self.package.verify(root)
            material = root / 'share/build'
            receipt = json.loads((material / 'server.blog-assets.json').read_bytes())
            receipt['identity']['build_mode'] = 'release'
            encoded = self.package.canonical_build_identity(receipt['identity'])
            receipt['identity_sha256'] = hashlib.sha256(encoded).hexdigest()
            (material / 'blog-build-identity.json').write_bytes(encoded)
            (material / 'server.blog-assets.json').write_text(json.dumps(receipt))
            with self.assertRaisesRegex(ValueError, 'executable does not contain the exact compiled Blog identity and digest'):
                self.package.write_manifest(root, manifest['identity'], 'release',
                                            manifest['source_tree_sha256'], False)

    def test_production_root_must_remain_visible_to_systemd_isolation(self):
        spec = importlib.util.spec_from_file_location('blog_installer', ROOT / 'src/tools/packaging/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        for name in ('/tmp', '/tmp/blog', '/var/tmp', '/var/tmp/blog', '/home', '/home/blog',
                     '/root', '/root/blog', '/run/user', '/run/user/1000/blog'):
            with self.assertRaises(ValueError):
                installer.validate_service_root(Path(name))
        installer.validate_service_root(Path('/opt/isarmg/blog'))
        installer.validate_service_root(Path('/var/lib/blog'))
        installer.validate_service_root(Path('/tmp/blog-fixture'), fixture=True)
        installer.validate_service_root(Path('/opt/tmp-blog'))

    def test_offline_environment_removes_only_declared_runtime_overrides(self):
        source = {name: 'pollution' for name in self.package.RUNTIME_OVERRIDE_ENV}
        retained = dict(BLOG_SOURCE_REVISION='a' * 40, BLOG_SOURCE_TREE_SHA256='b' * 64,
                        BLOG_BUILD_MODE='candidate', BLOG_SOURCE_DIRTY='true',
                        BLOG_BUILD_METADATA_DIR='/metadata', PATH='/usr/bin')
        source.update(retained)
        self.assertEqual(self.package.offline_environment(source), retained)
        self.assertEqual(source['BLOG_DATA_DIR'], 'pollution')

    def test_installer_writer_keeps_exclusive_metadata_and_closes_after_sync_failure(self):
        spec = importlib.util.spec_from_file_location('blog_installer', ROOT / 'src/tools/packaging/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            target = root / 'payload'
            uid, gid = os.geteuid(), os.getegid()
            payload = b'package bytes\x00\xff'
            previous_umask = os.umask(0o077)
            try:
                installer.write(target, payload, 0o640, uid, gid)
            finally:
                os.umask(previous_umask)
            info = target.stat()
            self.assertEqual((info.st_uid, info.st_gid, info.st_mode & 0o777), (uid, gid, 0o640))

            link = root / 'link'
            link.symlink_to(target.name)
            for destination in (target, link):
                with self.assertRaises(FileExistsError):
                    installer.write(destination, b'replacement', 0o600, uid, gid)
            self.assertEqual(target.read_bytes(), payload)
            self.assertTrue(link.is_symlink())

            failure = OSError(errno.EIO, 'fixture sync failure')
            failed_target = root / 'failed-sync'

            def fail_sync(descriptor):
                self.assertFalse(os.get_inheritable(descriptor))
                self.assertEqual(failed_target.read_bytes(), payload)
                raise failure

            with patch.object(installer.os, 'fsync', side_effect=fail_sync) as sync:
                with self.assertRaises(OSError) as raised:
                    installer.write(failed_target, payload, 0o640, uid, gid)
            self.assertIs(raised.exception, failure)
            with self.assertRaises(OSError) as closed:
                os.fstat(sync.call_args.args[0])
            self.assertEqual(closed.exception.errno, errno.EBADF)

    def test_installation_root_removes_inherited_acls_without_changing_parent(self):
        spec = importlib.util.spec_from_file_location('blog_installer', ROOT / 'src/tools/packaging/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        with tempfile.TemporaryDirectory() as temporary:
            parent = Path(temporary)
            # Linux POSIX ACL xattr v2: owner, named user, group, mask, other.
            # A named entry may redundantly name the owner. Use the mapped UID
            # so this real ACL test also works in a one-user namespace.
            named_uid = os.geteuid()
            acl = struct.pack('<I', 2) + b''.join(struct.pack('<HHI', *entry) for entry in
                                                ((1, 7, 0xffffffff), (2, 5, named_uid),
                                                 (4, 5, 0xffffffff), (16, 5, 0xffffffff),
                                                 (32, 0, 0xffffffff)))
            basic_acl = struct.pack('<I', 2) + b''.join(struct.pack('<HHI', *entry) for entry in
                                                      ((1, 7, 0xffffffff), (4, 5, 0xffffffff),
                                                       (32, 0, 0xffffffff)))
            try:
                os.setxattr(parent, 'system.posix_acl_default', basic_acl)
            except OSError as error:
                if error.errno in (errno.ENOTSUP, errno.EOPNOTSUPP):
                    self.skipTest('test filesystem does not support POSIX ACLs')
                raise
            os.setxattr(parent, 'system.posix_acl_default', acl)
            root = parent / 'instance'
            root.mkdir(mode=0o700)
            self.assertIn('system.posix_acl_default', os.listxattr(root))
            self.assertEqual(root.stat().st_mode & 0o777, 0o700)
            descriptor = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                installer.clear_inherited_acls(descriptor)
            finally:
                os.close(descriptor)
            self.assertEqual(os.getxattr(parent, 'system.posix_acl_default'), acl)
            self.assertNotIn('system.posix_acl_access', os.listxattr(root))
            self.assertNotIn('system.posix_acl_default', os.listxattr(root))
            config = root / 'config'
            config.mkdir(mode=0o750)
            configuration = config / 'config.json'
            configuration.write_text('{}')
            for path in (config, configuration):
                self.assertNotIn('system.posix_acl_access', os.listxattr(path))
                self.assertNotIn('system.posix_acl_default', os.listxattr(path))

    def test_acl_removal_only_ignores_absent_or_unsupported_attributes(self):
        spec = importlib.util.spec_from_file_location('blog_installer', ROOT / 'src/tools/packaging/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        for code in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
            with patch.object(installer.os, 'removexattr', side_effect=OSError(code, 'fixture')) as remove:
                installer.clear_inherited_acls(123)
                self.assertEqual(remove.call_args_list,
                                 [unittest.mock.call(123, 'system.posix_acl_default'),
                                  unittest.mock.call(123, 'system.posix_acl_access')])
        for code in (errno.EPERM, errno.EACCES, errno.EIO):
            with patch.object(installer.os, 'removexattr', side_effect=OSError(code, 'fixture')):
                with self.assertRaises(OSError):
                    installer.clear_inherited_acls(123)

    def test_installer_closes_directories_after_validation_and_acl_failures(self):
        spec = importlib.util.spec_from_file_location('blog_installer', ROOT / 'src/tools/packaging/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        open_directory = self.package.open_directory

        def descriptors():
            result = set()
            for value in os.listdir('/proc/self/fd'):
                descriptor = int(value)
                try:
                    os.fstat(descriptor)
                except OSError as error:
                    if error.errno != errno.EBADF:
                        raise
                else:
                    result.add(descriptor)
            return result

        for failure in ('existing-root', 'missing-config', 'acl-failure'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temporary:
                work = Path(temporary)
                source, root, config = work / 'package', work / 'instance', work / 'config.json'
                source.mkdir()
                self.fixture(source)
                if failure == 'existing-root':
                    root.mkdir()
                if failure != 'missing-config':
                    config.write_text('{}')
                before = descriptors()
                try:
                    # Use real directory descriptors and package verification.
                    # Host privilege/account provisioning are outside this failure test.
                    with patch.object(installer.os, 'geteuid', return_value=0), \
                            patch.object(installer.package, 'open_directory',
                                         side_effect=lambda path, **_flags: open_directory(path)), \
                            patch.object(installer, 'account', return_value=SimpleNamespace(pw_gid=os.getgid())), \
                            patch.object(installer.sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(b''))):
                        if failure == 'acl-failure':
                            error = OSError(errno.EIO, 'fixture ACL failure')
                            with patch.object(installer, 'clear_inherited_acls', side_effect=error):
                                with self.assertRaises(OSError) as raised:
                                    installer.install(source, root, config, 'admin', fixture=True)
                            self.assertIs(raised.exception, error)
                            self.assertTrue(root.is_dir(), 'retain partial installation for inspection')
                        else:
                            expected = ValueError if failure == 'existing-root' else FileNotFoundError
                            with self.assertRaises(expected):
                                installer.install(source, root, config, 'admin', fixture=True)
                    self.assertEqual(descriptors(), before)
                finally:
                    # A failing regression run must not itself retain the leaked descriptors.
                    for descriptor in descriptors() - before:
                        os.close(descriptor)

    def test_installer_rejects_writable_or_unowned_parent_chain(self):
        import os
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            writable = root / 'writable'
            writable.mkdir()
            writable.chmod(0o777)
            with self.assertRaises(ValueError):
                self.package.trusted_directory(writable)
            writable.chmod(0o770)
            with self.assertRaises(ValueError):
                self.package.trusted_directory(writable)
            target = root / 'safe'
            target.mkdir()
            link = root / 'link'
            link.symlink_to(target)
            # An unprivileged fixture can fail the root-ownership check before
            # reaching the symlink; both paths must reject it.
            with self.assertRaises((OSError, ValueError)):
                self.package.trusted_directory(link)
            if os.geteuid() == 0:
                writable.chmod(0o755)
                os.chown(writable, 65534, 65534)
                with self.assertRaises(ValueError):
                    self.package.trusted_directory(writable)

    def test_duplicate_json_and_traversal_paths_are_rejected(self):
        with self.assertRaises(ValueError):
            self.package.loads(b'{"product":"blog","product":"forged"}')
        for name in ('../bin/blog', '/bin/blog', 'bin/../blog', 'bin//blog', 'state/site.sqlite'):
            with self.assertRaises(ValueError):
                self.package.relative(name)

    def test_staging_accepts_stable_source_and_rejects_material_copy_changes(self):
        previous_umask = os.umask(0o022)  # The stager's command-line entry sets this.
        self.addCleanup(os.umask, previous_umask)
        with tempfile.TemporaryDirectory() as temporary:
            work = Path(temporary)
            payload = work / 'payload'
            payload.mkdir()
            web_licenses = {name: name.encode() for name in stager.WEB_LICENSES}
            self.fixture(payload, web_assets=web_licenses)
            metadata = work / 'metadata'
            shutil.copytree(payload / 'share/build', metadata)
            (metadata / 'server.blog-assets.json').unlink()
            binary = work / 'server'
            shutil.copyfile(payload / 'bin/blog', binary)
            shutil.copyfile(payload / 'share/build/server.blog-assets.json',
                            Path(str(binary) + '.blog-assets.json'))
            source = work / 'source'
            for name in ('package.py', 'install.py', 'maintenance.py'):
                target = source / 'src/tools/packaging' / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / 'src/tools/packaging' / name, target)
            for origin in ('src/application/LICENSE', 'src/tools/assets/LICENSE', 'LICENSE',
                           'deploy/linux-x86_64/config.json.example', 'deploy/linux-x86_64/README.md',
                           *(f'docs/{name}.md' for name in
                             ('getting-started', 'configuration', 'content-management', 'operations',
                              'data-and-request-contracts'))):
                target = source / origin
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / origin, target)
            manifest = source / 'src/server/Cargo.toml'
            manifest.parent.mkdir(parents=True, exist_ok=True)
            manifest.write_text('[package]\nversion = "1.0.1"\n')
            vendor = source / 'vendor/example-1.0.0'
            (vendor / 'legal').mkdir(parents=True)
            (vendor / 'Cargo.toml').write_text('[package]\nlicense-file = "legal/terms.txt"\n')
            (vendor / 'legal/terms.txt').write_text('Example terms')
            (vendor / 'NOTICE').write_text('Example notice')
            web_assets = source / 'src/web/dist/assets'
            web_assets.mkdir(parents=True)
            for name, value in web_licenses.items():
                (web_assets / name).write_bytes(value)
            original_license = (source / 'LICENSE').read_bytes()
            stamp = dict(source_revision='a' * 40, source_dirty=True, source_tree_sha256='c' * 64)

            def source_stamp():
                return {**stamp, 'source_tree_sha256':
                        'c' * 64 if (source / 'LICENSE').read_bytes() == original_license else 'f' * 64}

            def build_setup(_identity, output):
                output.mkdir(exist_ok=True)
                for name in ('blog-build-identity.json', 'blog-schema.json'):
                    shutil.copyfile(metadata / name, output / name)
                return binary

            stage_documentation = stager.stage_documentation

            def change_material(destination, revision, *, source):
                stage_documentation(destination, revision, source=source)
                (source / 'LICENSE').write_bytes(original_license + b'changed while staging')

            with patch.object(stager, 'SOURCE', source), \
                    patch.object(stager, 'current_source_stamp', side_effect=source_stamp), \
                    patch.object(stager, 'build_setup', side_effect=build_setup), \
                    patch.object(stager, 'command', return_value='1700000000\n'):
                archive = stager.build(binary, metadata, work / 'stable-output')
                archive_digest = hashlib.sha256(archive.read_bytes()).hexdigest()
                self.assertEqual((archive.parent / 'SHA256SUMS').read_text(), f'{archive_digest}  {archive.name}\n')
                with tarfile.open(archive) as packed:
                    prefix = 'blog-1.0.1-linux-x86_64/share/'
                    for name in ('README.md', 'docs/configuration.md', 'docs/operations.md',
                                 'docs/content-management.md', 'docs/data-and-request-contracts.md'):
                        self.assertIn(prefix + name, packed.getnames())
                    with packed.extractfile(prefix + 'LICENSE') as license:
                        self.assertEqual(license.read(), original_license)
                    for name, value in web_licenses.items():
                        with packed.extractfile(prefix + 'licenses/web/' + name) as license:
                            self.assertEqual(license.read(), value)
                    for name, content in (('legal/terms.txt', b'Example terms'),
                                          ('NOTICE', b'Example notice')):
                        with packed.extractfile(prefix + 'licenses/vendor/example-1.0.0/' + name) as notice:
                            self.assertEqual(notice.read(), content)
                # The real payload is copied; only Cargo and Git commands are
                # substituted. The changed legal input must invalidate staging.
                with patch.object(stager, 'stage_documentation', side_effect=change_material):
                    with self.assertRaisesRegex(ValueError, 'source changed while staging'):
                        stager.build(binary, metadata, work / 'output')
            self.assertFalse((work / 'output').exists())


if __name__ == '__main__':
    unittest.main()
