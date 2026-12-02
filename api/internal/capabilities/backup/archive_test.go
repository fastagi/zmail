package backup

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBundle_RoundTripWithNestedAttachments(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	dumpContent := []byte("PGDMP-fake-custom-dump-payload-123456")
	if err := os.WriteFile(dumpPath, dumpContent, 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}

	attachmentsDir := filepath.Join(root, "attachments")
	files := map[string][]byte{
		"root.txt":            []byte("hello root attachment"),
		"2026/05/invoice.pdf": []byte("%PDF-1.7-fake-content"),
		"2026/05/sub/img.bin": {0x00, 0x01, 0x02, 0xFF, 0xFE},
	}
	for rel, content := range files {
		full := filepath.Join(attachmentsDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatalf("mkdir %s: %v", rel, err)
		}
		if err := os.WriteFile(full, content, 0o600); err != nil {
			t.Fatalf("write %s: %v", rel, err)
		}
	}

	bundlePath := filepath.Join(root, "bundle.tar.gz")
	createdAt := time.Date(2026, time.May, 15, 10, 30, 0, 0, time.UTC)
	inputManifest := Manifest{
		FormatVersion: FormatVersion,
		BackupID:      "20260515T103000Z-abcd1234",
		CreatedAt:     createdAt,
		Encryption:    EncryptionAlgorithm,
		Database: DatabaseManifest{
			Format:      "pg_custom",
			TableCounts: map[string]int64{"messages": 42, "users": 3},
		},
		Attachments: AttachmentsManifest{
			DBAttachmentCount: 3,
			DBAttachmentBytes: 1024,
		},
	}

	outManifest, err := CreateBundle(bundlePath, dumpPath, attachmentsDir, true, inputManifest)
	if err != nil {
		t.Fatalf("CreateBundle: %v", err)
	}

	if outManifest.Database.SizeBytes != int64(len(dumpContent)) {
		t.Fatalf("database size = %d, want %d", outManifest.Database.SizeBytes, len(dumpContent))
	}
	if outManifest.Attachments.FileCount != len(files) {
		t.Fatalf("file count = %d, want %d", outManifest.Attachments.FileCount, len(files))
	}

	info, err := os.Stat(bundlePath)
	if err != nil {
		t.Fatalf("stat bundle: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("bundle mode = %o, want 0600", info.Mode().Perm())
	}

	extractDir := filepath.Join(root, "extracted")
	gotManifest, gotDumpPath, gotAttachmentsDir, err := ExtractBundle(bundlePath, extractDir)
	if err != nil {
		t.Fatalf("ExtractBundle: %v", err)
	}

	if gotManifest.BackupID != inputManifest.BackupID {
		t.Fatalf("backup id = %q, want %q", gotManifest.BackupID, inputManifest.BackupID)
	}
	if gotManifest.Database.SHA256 != outManifest.Database.SHA256 {
		t.Fatalf("dump sha256 mismatch")
	}

	extractedDump, err := os.ReadFile(gotDumpPath)
	if err != nil {
		t.Fatalf("read extracted dump: %v", err)
	}
	if string(extractedDump) != string(dumpContent) {
		t.Fatalf("extracted dump content mismatch")
	}

	for rel, wantContent := range files {
		gotBytes, err := os.ReadFile(filepath.Join(gotAttachmentsDir, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatalf("read extracted attachment %s: %v", rel, err)
		}
		if string(gotBytes) != string(wantContent) {
			t.Fatalf("attachment %s content mismatch", rel)
		}
	}
}

func TestBundle_EmptyAttachmentsDir(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	if err := os.WriteFile(dumpPath, []byte("dump-only"), 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}

	emptyDir := filepath.Join(root, "empty-attachments")
	if err := os.MkdirAll(emptyDir, 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	bundlePath := filepath.Join(root, "bundle.tar.gz")
	manifest, err := CreateBundle(bundlePath, dumpPath, emptyDir, true, Manifest{
		BackupID:  "20260515T110000Z-00001111",
		CreatedAt: time.Now().UTC(),
	})
	if err != nil {
		t.Fatalf("CreateBundle: %v", err)
	}
	if manifest.Attachments.FileCount != 0 || manifest.Attachments.FileBytes != 0 {
		t.Fatalf("expected 0 attachments, got count=%d bytes=%d", manifest.Attachments.FileCount, manifest.Attachments.FileBytes)
	}

	extractDir := filepath.Join(root, "out")
	gotManifest, gotDumpPath, gotAttachmentsDir, err := ExtractBundle(bundlePath, extractDir)
	if err != nil {
		t.Fatalf("ExtractBundle: %v", err)
	}
	if gotManifest.Attachments.FileCount != 0 {
		t.Fatalf("got file count %d, want 0", gotManifest.Attachments.FileCount)
	}
	if _, err := os.Stat(gotDumpPath); err != nil {
		t.Fatalf("stat dump: %v", err)
	}
	if _, err := os.Stat(gotAttachmentsDir); err != nil {
		t.Fatalf("stat attachments dir: %v", err)
	}
}

func TestExtractBundle_CorruptedDumpChecksumFails(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	bundlePath := filepath.Join(root, "bad-dump.tar.gz")

	manifest := Manifest{
		FormatVersion: FormatVersion,
		BackupID:      "bad-dump",
		CreatedAt:     time.Now().UTC(),
		Encryption:    EncryptionAlgorithm,
		Database: DatabaseManifest{
			Format:    "pg_custom",
			Filename:  "database.dump",
			SizeBytes: 5,
			SHA256:    "0000000000000000000000000000000000000000000000000000000000000000",
		},
		Attachments: AttachmentsManifest{
			Files: []AttachmentFileManifest{},
		},
	}
	manifestJSON, err := json.Marshal(manifest)
	if err != nil {
		t.Fatalf("marshal manifest: %v", err)
	}

	writeCustomTarGz(t, bundlePath, []tarSpec{
		{name: "manifest.json", typeflag: tar.TypeReg, body: manifestJSON},
		{name: "database.dump", typeflag: tar.TypeReg, body: []byte("hello")},
	})

	_, _, _, err = ExtractBundle(bundlePath, filepath.Join(root, "out"))
	if !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}
}

func TestExtractBundle_CorruptedAttachmentChecksumFails(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	dumpBody := []byte("valid-dump")
	if err := os.WriteFile(dumpPath, dumpBody, 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}
	dumpSize, dumpSHA, err := FileSHA256(dumpPath)
	if err != nil {
		t.Fatalf("FileSHA256: %v", err)
	}

	manifest := Manifest{
		FormatVersion: FormatVersion,
		BackupID:      "bad-attachment",
		CreatedAt:     time.Now().UTC(),
		Encryption:    EncryptionAlgorithm,
		Database: DatabaseManifest{
			Format:    "pg_custom",
			Filename:  "database.dump",
			SizeBytes: dumpSize,
			SHA256:    dumpSHA,
		},
		Attachments: AttachmentsManifest{
			FileCount: 1,
			FileBytes: 4,
			Files: []AttachmentFileManifest{
				{
					Path:      "a.txt",
					SizeBytes: 4,
					SHA256:    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
				},
			},
		},
	}
	manifestJSON, err := json.Marshal(manifest)
	if err != nil {
		t.Fatalf("marshal manifest: %v", err)
	}

	bundlePath := filepath.Join(root, "bad-att.tar.gz")
	writeCustomTarGz(t, bundlePath, []tarSpec{
		{name: "manifest.json", typeflag: tar.TypeReg, body: manifestJSON},
		{name: "database.dump", typeflag: tar.TypeReg, body: dumpBody},
		{name: "attachments/a.txt", typeflag: tar.TypeReg, body: []byte("test")},
	})

	_, _, _, err = ExtractBundle(bundlePath, filepath.Join(root, "out"))
	if !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}
}

func TestExtractBundle_PathTraversalRejected(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	bundlePath := filepath.Join(root, "traversal.tar.gz")
	writeCustomTarGz(t, bundlePath, []tarSpec{
		{name: "../escape.txt", typeflag: tar.TypeReg, body: []byte("pwned")},
	})

	_, _, _, err := ExtractBundle(bundlePath, filepath.Join(root, "out"))
	if !errors.Is(err, ErrUnsafeArchivePath) {
		t.Fatalf("expected ErrUnsafeArchivePath, got %v", err)
	}
}

func TestExtractBundle_SymlinkRejected(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	bundlePath := filepath.Join(root, "symlink.tar.gz")
	writeCustomTarGz(t, bundlePath, []tarSpec{
		{name: "attachments/link", typeflag: tar.TypeSymlink, linkname: "/etc/passwd"},
	})

	_, _, _, err := ExtractBundle(bundlePath, filepath.Join(root, "out"))
	if !errors.Is(err, ErrUnsupportedArchiveEntry) {
		t.Fatalf("expected ErrUnsupportedArchiveEntry, got %v", err)
	}
}

func TestCreateBundle_SymlinkInAttachmentsRejected(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	if err := os.WriteFile(dumpPath, []byte("dump"), 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}
	attDir := filepath.Join(root, "attachments")
	if err := os.MkdirAll(attDir, 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.Symlink(dumpPath, filepath.Join(attDir, "evil-link")); err != nil {
		t.Fatalf("symlink: %v", err)
	}

	_, err := CreateBundle(filepath.Join(root, "bundle.tar.gz"), dumpPath, attDir, true, Manifest{BackupID: "test"})
	if !errors.Is(err, ErrUnsupportedArchiveEntry) {
		t.Fatalf("expected ErrUnsupportedArchiveEntry, got %v", err)
	}
}

func TestCreateBundle_ManifestTooLargeFails(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	if err := os.WriteFile(dumpPath, []byte("dump"), 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}

	oversizedManifest := Manifest{
		BackupID:  "oversized-manifest",
		CreatedAt: time.Now().UTC(),
		Database: DatabaseManifest{
			TableCounts: map[string]int64{
				strings.Repeat("t", maxManifestBytes+1): 1,
			},
		},
	}

	_, err := CreateBundle(filepath.Join(root, "bundle.tar.gz"), dumpPath, "", false, oversizedManifest)
	if !errors.Is(err, ErrManifestTooLarge) {
		t.Fatalf("expected ErrManifestTooLarge, got %v", err)
	}
}

func TestCreateBundle_MissingAttachmentsDirBehavior(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dumpPath := filepath.Join(root, "source.dump")
	if err := os.WriteFile(dumpPath, []byte("dump"), 0o600); err != nil {
		t.Fatalf("write dump: %v", err)
	}
	missingDir := filepath.Join(root, "does-not-exist")

	t.Run("required_missing_fails", func(t *testing.T) {
		t.Parallel()
		_, err := CreateBundle(filepath.Join(root, "req.tar.gz"), dumpPath, missingDir, true, Manifest{
			BackupID:  "req-missing",
			CreatedAt: time.Now().UTC(),
		})
		if !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expected os.ErrNotExist when requireAttachmentsDir=true, got %v", err)
		}
	})

	t.Run("optional_missing_succeeds_empty", func(t *testing.T) {
		t.Parallel()
		manifest, err := CreateBundle(filepath.Join(root, "opt.tar.gz"), dumpPath, missingDir, false, Manifest{
			BackupID:  "opt-missing",
			CreatedAt: time.Now().UTC(),
		})
		if err != nil {
			t.Fatalf("expected nil error when requireAttachmentsDir=false, got %v", err)
		}
		if manifest.Attachments.FileCount != 0 || manifest.Attachments.FileBytes != 0 {
			t.Fatalf("expected 0 attachments, got count=%d bytes=%d", manifest.Attachments.FileCount, manifest.Attachments.FileBytes)
		}
	})
}

type tarSpec struct {
	name     string
	typeflag byte
	body     []byte
	linkname string
}

func writeCustomTarGz(t *testing.T, dstPath string, entries []tarSpec) {
	t.Helper()

	f, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		t.Fatalf("create tar.gz: %v", err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)

	for _, e := range entries {
		hdr := &tar.Header{
			Name:     e.name,
			Mode:     0o600,
			Size:     int64(len(e.body)),
			Typeflag: e.typeflag,
			Linkname: e.linkname,
			ModTime:  time.Now().UTC(),
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("write tar header %s: %v", e.name, err)
		}
		if len(e.body) > 0 {
			if _, err := tw.Write(e.body); err != nil {
				t.Fatalf("write tar body %s: %v", e.name, err)
			}
		}
	}

	if err := tw.Close(); err != nil {
		t.Fatalf("close tar: %v", err)
	}
	if err := gz.Close(); err != nil {
		t.Fatalf("close gzip: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close file: %v", err)
	}
}
