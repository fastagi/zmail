package backup

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	manifestEntryName      = "manifest.json"
	databaseDumpEntryName  = "database.dump"
	attachmentsEntryPrefix = "attachments/"
	maxManifestBytes       = 16 * 1024 * 1024
)

var (
	// ErrUnsafeArchivePath indicates an archive entry attempted path traversal or used an invalid path.
	ErrUnsafeArchivePath = errors.New("backup: unsafe archive path")
	// ErrUnsupportedArchiveEntry indicates an archive contained a symlink, hardlink, or non-regular entry.
	ErrUnsupportedArchiveEntry = errors.New("backup: unsupported archive entry type")
	// ErrChecksumMismatch indicates a file's SHA-256 digest or size did not match the manifest.
	ErrChecksumMismatch = errors.New("backup: checksum mismatch")
	// ErrInvalidManifest indicates a missing, oversized, or invalid manifest.json inside a bundle.
	ErrInvalidManifest = errors.New("backup: invalid bundle manifest")
	// ErrManifestTooLarge indicates the marshaled manifest exceeds the maximum allowed size.
	ErrManifestTooLarge = errors.New("backup: manifest exceeds maximum allowed size")
)

// Manifest describes the contents and integrity checksums of an unencrypted backup bundle.
type Manifest struct {
	FormatVersion int                 `json:"format_version"`
	BackupID      string              `json:"backup_id"`
	CreatedAt     time.Time           `json:"created_at"`
	Encryption    string              `json:"encryption"`
	Database      DatabaseManifest    `json:"database"`
	Attachments   AttachmentsManifest `json:"attachments"`
}

// DatabaseManifest records metadata and integrity verification details for the database dump.
type DatabaseManifest struct {
	Format      string           `json:"format"`
	Filename    string           `json:"filename"`
	SizeBytes   int64            `json:"size_bytes"`
	SHA256      string           `json:"sha256"`
	TableCounts map[string]int64 `json:"table_counts,omitempty"`
}

// AttachmentsManifest records database attachment inventory and packaged file checksums.
type AttachmentsManifest struct {
	DBAttachmentCount     int                      `json:"db_attachment_count"`
	DBAttachmentBytes     int64                    `json:"db_attachment_bytes"`
	DBAttachmentChecksums map[string]string        `json:"db_attachment_checksums,omitempty"`
	FileCount             int                      `json:"file_count"`
	FileBytes             int64                    `json:"file_bytes"`
	Files                 []AttachmentFileManifest `json:"files"`
}

// AttachmentFileManifest describes a single packaged attachment file.
type AttachmentFileManifest struct {
	Path      string `json:"path"`
	SizeBytes int64  `json:"size_bytes"`
	SHA256    string `json:"sha256"`
}

// FileSHA256 returns the byte size and lowercase hex-encoded SHA-256 digest of a file.
func FileSHA256(filePath string) (size int64, hexDigest string, err error) {
	f, err := os.Open(filePath)
	if err != nil {
		return 0, "", fmt.Errorf("backup: open file for hashing: %w", err)
	}
	defer func() {
		_ = f.Close()
	}()

	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return 0, "", fmt.Errorf("backup: hash file: %w", err)
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

type collectedAttachment struct {
	relPath  string
	fullPath string
}

// CreateBundle hashes dumpPath and all regular files under attachmentsDir (if non-empty and present),
// populates manifest fields, and writes manifest.json, database.dump, and attachments/<relpath>
// into a gzip-compressed tar archive at dstPath with mode 0600.
func CreateBundle(
	dstPath string,
	dumpPath string,
	attachmentsDir string,
	requireAttachmentsDir bool,
	manifest Manifest,
) (Manifest, error) {
	if strings.TrimSpace(dstPath) == "" {
		return Manifest{}, errors.New("backup: bundle destination path is empty")
	}
	if strings.TrimSpace(dumpPath) == "" {
		return Manifest{}, errors.New("backup: database dump path is empty")
	}

	dumpInfo, err := os.Lstat(dumpPath)
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: stat database dump: %w", err)
	}
	if !dumpInfo.Mode().IsRegular() {
		return Manifest{}, fmt.Errorf("%w: database dump is not a regular file", ErrUnsupportedArchiveEntry)
	}

	dumpSize, dumpSHA, err := FileSHA256(dumpPath)
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: hash database dump: %w", err)
	}

	if manifest.FormatVersion == 0 {
		manifest.FormatVersion = FormatVersion
	}
	if manifest.Encryption == "" {
		manifest.Encryption = EncryptionAlgorithm
	}
	if manifest.Database.Format == "" {
		manifest.Database.Format = "pg_custom"
	}
	manifest.Database.Filename = databaseDumpEntryName
	manifest.Database.SizeBytes = dumpSize
	manifest.Database.SHA256 = dumpSHA

	attachments, err := collectAttachments(attachmentsDir, requireAttachmentsDir)
	if err != nil {
		return Manifest{}, err
	}

	manifest.Attachments.FileCount = len(attachments)
	manifest.Attachments.FileBytes = 0
	manifest.Attachments.Files = make([]AttachmentFileManifest, 0, len(attachments))

	for _, item := range attachments {
		size, digest, hashErr := FileSHA256(item.fullPath)
		if hashErr != nil {
			return Manifest{}, fmt.Errorf("backup: hash attachment %q: %w", item.relPath, hashErr)
		}
		manifest.Attachments.FileBytes += size
		manifest.Attachments.Files = append(manifest.Attachments.Files, AttachmentFileManifest{
			Path:      item.relPath,
			SizeBytes: size,
			SHA256:    digest,
		})
	}

	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: marshal manifest: %w", err)
	}
	if len(manifestBytes) > maxManifestBytes {
		return Manifest{}, fmt.Errorf("%w: manifest is %d bytes (max %d)", ErrManifestTooLarge, len(manifestBytes), maxManifestBytes)
	}

	outFile, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: create bundle file: %w", err)
	}

	success := false
	defer func() {
		if !success {
			_ = outFile.Close()
			_ = os.Remove(dstPath)
		}
	}()

	modTime := manifest.CreatedAt.UTC()
	if modTime.IsZero() {
		modTime = time.Now().UTC()
	}

	gzWriter := gzip.NewWriter(outFile)
	tarWriter := tar.NewWriter(gzWriter)

	if err := writeTarBytes(tarWriter, manifestEntryName, manifestBytes, modTime); err != nil {
		return Manifest{}, fmt.Errorf("backup: write manifest entry: %w", err)
	}
	if err := writeTarFile(tarWriter, databaseDumpEntryName, dumpPath, dumpSize, modTime); err != nil {
		return Manifest{}, fmt.Errorf("backup: write database dump entry: %w", err)
	}
	for i, item := range attachments {
		entryName := attachmentsEntryPrefix + item.relPath
		expectedSize := manifest.Attachments.Files[i].SizeBytes
		if err := writeTarFile(tarWriter, entryName, item.fullPath, expectedSize, modTime); err != nil {
			return Manifest{}, fmt.Errorf("backup: write attachment %q: %w", item.relPath, err)
		}
	}

	if err := tarWriter.Close(); err != nil {
		return Manifest{}, fmt.Errorf("backup: finalize tar archive: %w", err)
	}
	if err := gzWriter.Close(); err != nil {
		return Manifest{}, fmt.Errorf("backup: finalize gzip stream: %w", err)
	}
	if err := outFile.Close(); err != nil {
		return Manifest{}, fmt.Errorf("backup: close bundle file: %w", err)
	}

	success = true
	return manifest, nil
}

func collectAttachments(attachmentsDir string, requireDir bool) ([]collectedAttachment, error) {
	if strings.TrimSpace(attachmentsDir) == "" {
		if requireDir {
			return nil, fmt.Errorf("backup: attachments directory is required: %w", os.ErrNotExist)
		}
		return nil, nil
	}

	info, err := os.Lstat(attachmentsDir)
	if err != nil {
		if !requireDir && errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("backup: stat attachments directory: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("%w: attachments directory must not be a symlink", ErrUnsupportedArchiveEntry)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("%w: attachments path is not a directory", ErrUnsupportedArchiveEntry)
	}

	var items []collectedAttachment
	err = filepath.WalkDir(attachmentsDir, func(currentPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if currentPath == attachmentsDir {
			return nil
		}

		entryInfo, statErr := os.Lstat(currentPath)
		if statErr != nil {
			return statErr
		}
		mode := entryInfo.Mode()
		if mode&os.ModeSymlink != 0 {
			return fmt.Errorf("%w: symlink not allowed in attachments", ErrUnsupportedArchiveEntry)
		}
		if entryInfo.IsDir() {
			return nil
		}
		if !mode.IsRegular() {
			return fmt.Errorf("%w: irregular file not allowed in attachments", ErrUnsupportedArchiveEntry)
		}

		rel, relErr := filepath.Rel(attachmentsDir, currentPath)
		if relErr != nil {
			return relErr
		}
		relSlash := filepath.ToSlash(rel)
		if pathErr := validateRelativePath(relSlash); pathErr != nil {
			return pathErr
		}
		items = append(items, collectedAttachment{
			relPath:  relSlash,
			fullPath: currentPath,
		})
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("backup: walk attachments directory: %w", err)
	}

	sort.Slice(items, func(i, j int) bool {
		return items[i].relPath < items[j].relPath
	})
	return items, nil
}

func writeTarBytes(tw *tar.Writer, name string, data []byte, modTime time.Time) error {
	hdr := &tar.Header{
		Name:     name,
		Mode:     0o600,
		Size:     int64(len(data)),
		Typeflag: tar.TypeReg,
		ModTime:  modTime,
	}
	if err := tw.WriteHeader(hdr); err != nil {
		return err
	}
	_, err := io.Copy(tw, bytes.NewReader(data))
	return err
}

func writeTarFile(tw *tar.Writer, name string, srcPath string, expectedSize int64, modTime time.Time) error {
	f, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer func() {
		_ = f.Close()
	}()

	hdr := &tar.Header{
		Name:     name,
		Mode:     0o600,
		Size:     expectedSize,
		Typeflag: tar.TypeReg,
		ModTime:  modTime,
	}
	if err = tw.WriteHeader(hdr); err != nil {
		return err
	}

	copied, err := io.Copy(tw, io.LimitReader(f, expectedSize))
	if err != nil {
		return err
	}
	if copied != expectedSize {
		return fmt.Errorf("backup: file %q size changed during archival", name)
	}
	return nil
}

type extractedFileDigest struct {
	size   int64
	sha256 string
}

// ExtractBundle safely extracts a backup .tar.gz bundle into destDir, rejecting path traversal,
// absolute paths, symlinks, hardlinks, device files, and oversized manifests. It verifies
// database.dump and every attachment file's SHA-256 checksum against manifest.json.
func ExtractBundle(bundlePath string, destDir string) (Manifest, string, string, error) {
	if strings.TrimSpace(bundlePath) == "" {
		return Manifest{}, "", "", errors.New("backup: bundle path is empty")
	}
	if strings.TrimSpace(destDir) == "" {
		return Manifest{}, "", "", errors.New("backup: destination directory is empty")
	}

	if err := os.MkdirAll(destDir, 0o700); err != nil {
		return Manifest{}, "", "", fmt.Errorf("backup: create destination directory: %w", err)
	}
	absDestDir, err := filepath.Abs(destDir)
	if err != nil {
		return Manifest{}, "", "", fmt.Errorf("backup: resolve destination directory: %w", err)
	}

	f, err := os.Open(bundlePath)
	if err != nil {
		return Manifest{}, "", "", fmt.Errorf("backup: open bundle: %w", err)
	}
	defer func() {
		_ = f.Close()
	}()

	gzReader, err := gzip.NewReader(f)
	if err != nil {
		return Manifest{}, "", "", fmt.Errorf("backup: open gzip reader: %w", err)
	}
	defer func() {
		_ = gzReader.Close()
	}()

	tarReader := tar.NewReader(gzReader)

	var (
		manifest       Manifest
		seenManifest   bool
		seenDump       bool
		dumpDigest     extractedFileDigest
		dumpPath       string
		extractedFiles = make(map[string]extractedFileDigest)
	)

	for {
		hdr, err := tarReader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Manifest{}, "", "", fmt.Errorf("backup: read tar entry: %w", err)
		}

		if hdr.Size < 0 {
			return Manifest{}, "", "", fmt.Errorf("%w: negative size for entry %q", ErrInvalidManifest, hdr.Name)
		}

		switch hdr.Typeflag {
		case tar.TypeReg, tar.TypeDir:
		default:
			return Manifest{}, "", "", fmt.Errorf("%w: entry %q has type %d", ErrUnsupportedArchiveEntry, hdr.Name, hdr.Typeflag)
		}

		cleanName, err := sanitizeArchiveEntryName(hdr.Name, hdr.Typeflag == tar.TypeDir)
		if err != nil {
			return Manifest{}, "", "", err
		}

		targetPath, err := joinContainedPath(absDestDir, cleanName)
		if err != nil {
			return Manifest{}, "", "", err
		}

		if hdr.Typeflag == tar.TypeDir {
			if cleanName != "attachments" && !strings.HasPrefix(cleanName, attachmentsEntryPrefix) {
				return Manifest{}, "", "", fmt.Errorf("%w: unexpected directory %q", ErrUnsafeArchivePath, hdr.Name)
			}
			if err := os.MkdirAll(targetPath, 0o700); err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: create extracted directory: %w", err)
			}
			continue
		}

		switch {
		case cleanName == manifestEntryName:
			if seenManifest {
				return Manifest{}, "", "", fmt.Errorf("%w: duplicate manifest.json", ErrInvalidManifest)
			}
			rawManifest, err := io.ReadAll(io.LimitReader(tarReader, maxManifestBytes+1))
			if err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: read manifest.json: %w", err)
			}
			if len(rawManifest) > maxManifestBytes {
				return Manifest{}, "", "", fmt.Errorf("%w: manifest.json exceeds %d bytes", ErrInvalidManifest, maxManifestBytes)
			}
			if err := json.Unmarshal(rawManifest, &manifest); err != nil {
				return Manifest{}, "", "", fmt.Errorf("%w: parse manifest.json: %w", ErrInvalidManifest, err)
			}
			if err := os.WriteFile(targetPath, rawManifest, 0o600); err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: write extracted manifest: %w", err)
			}
			seenManifest = true

		case cleanName == databaseDumpEntryName:
			if seenDump {
				return Manifest{}, "", "", fmt.Errorf("%w: duplicate database.dump", ErrInvalidManifest)
			}
			digest, err := extractFileWithSHA256(tarReader, targetPath)
			if err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: extract database.dump: %w", err)
			}
			dumpDigest = digest
			dumpPath = targetPath
			seenDump = true

		case strings.HasPrefix(cleanName, attachmentsEntryPrefix):
			relPath := strings.TrimPrefix(cleanName, attachmentsEntryPrefix)
			if err := validateRelativePath(relPath); err != nil {
				return Manifest{}, "", "", err
			}
			if _, dup := extractedFiles[relPath]; dup {
				return Manifest{}, "", "", fmt.Errorf("%w: duplicate attachment %q", ErrInvalidManifest, relPath)
			}
			if err := os.MkdirAll(filepath.Dir(targetPath), 0o700); err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: create attachment directory: %w", err)
			}
			digest, err := extractFileWithSHA256(tarReader, targetPath)
			if err != nil {
				return Manifest{}, "", "", fmt.Errorf("backup: extract attachment %q: %w", relPath, err)
			}
			extractedFiles[relPath] = digest

		default:
			return Manifest{}, "", "", fmt.Errorf("%w: unexpected archive entry %q", ErrUnsafeArchivePath, hdr.Name)
		}
	}

	if !seenManifest {
		return Manifest{}, "", "", fmt.Errorf("%w: missing manifest.json", ErrInvalidManifest)
	}
	if !seenDump {
		return Manifest{}, "", "", fmt.Errorf("%w: missing database.dump", ErrInvalidManifest)
	}
	if manifest.FormatVersion != FormatVersion {
		return Manifest{}, "", "", fmt.Errorf("%w: unsupported format version %d", ErrInvalidManifest, manifest.FormatVersion)
	}

	if manifest.Database.SHA256 == "" ||
		!strings.EqualFold(manifest.Database.SHA256, dumpDigest.sha256) ||
		manifest.Database.SizeBytes != dumpDigest.size {
		return Manifest{}, "", "", fmt.Errorf("%w: database.dump verification failed", ErrChecksumMismatch)
	}

	if manifest.Attachments.FileCount != len(manifest.Attachments.Files) {
		return Manifest{}, "", "", fmt.Errorf("%w: attachment file count mismatch", ErrInvalidManifest)
	}

	expectedPaths := make(map[string]struct{}, len(manifest.Attachments.Files))
	var totalAttachmentBytes int64
	for _, listed := range manifest.Attachments.Files {
		if err := validateRelativePath(listed.Path); err != nil {
			return Manifest{}, "", "", err
		}
		if _, dup := expectedPaths[listed.Path]; dup {
			return Manifest{}, "", "", fmt.Errorf("%w: duplicate manifest attachment %q", ErrInvalidManifest, listed.Path)
		}
		expectedPaths[listed.Path] = struct{}{}

		actual, ok := extractedFiles[listed.Path]
		if !ok {
			return Manifest{}, "", "", fmt.Errorf("%w: missing attachment %q", ErrChecksumMismatch, listed.Path)
		}
		if listed.SHA256 == "" ||
			!strings.EqualFold(listed.SHA256, actual.sha256) ||
			listed.SizeBytes != actual.size {
			return Manifest{}, "", "", fmt.Errorf("%w: attachment %q verification failed", ErrChecksumMismatch, listed.Path)
		}
		totalAttachmentBytes += actual.size
	}

	if len(extractedFiles) != len(expectedPaths) {
		return Manifest{}, "", "", fmt.Errorf("%w: bundle contains unlisted attachment files", ErrInvalidManifest)
	}
	if manifest.Attachments.FileBytes != totalAttachmentBytes {
		return Manifest{}, "", "", fmt.Errorf("%w: attachment total bytes mismatch", ErrInvalidManifest)
	}

	extractedAttachmentsDir := filepath.Join(absDestDir, "attachments")
	if err := os.MkdirAll(extractedAttachmentsDir, 0o700); err != nil {
		return Manifest{}, "", "", fmt.Errorf("backup: ensure extracted attachments directory: %w", err)
	}

	return manifest, dumpPath, extractedAttachmentsDir, nil
}

func extractFileWithSHA256(r io.Reader, dstPath string) (extractedFileDigest, error) {
	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return extractedFileDigest{}, err
	}

	h := sha256.New()
	n, copyErr := io.Copy(io.MultiWriter(out, h), r)
	closeErr := out.Close()
	if copyErr != nil {
		_ = os.Remove(dstPath)
		return extractedFileDigest{}, copyErr
	}
	if closeErr != nil {
		_ = os.Remove(dstPath)
		return extractedFileDigest{}, closeErr
	}
	return extractedFileDigest{
		size:   n,
		sha256: hex.EncodeToString(h.Sum(nil)),
	}, nil
}

func sanitizeArchiveEntryName(raw string, isDir bool) (string, error) {
	if raw == "" || strings.ContainsRune(raw, '\x00') || strings.ContainsRune(raw, '\\') {
		return "", fmt.Errorf("%w: invalid entry name %q", ErrUnsafeArchivePath, raw)
	}
	if strings.HasPrefix(raw, "/") {
		return "", fmt.Errorf("%w: absolute path %q", ErrUnsafeArchivePath, raw)
	}
	trimmed := raw
	if isDir {
		trimmed = strings.TrimSuffix(trimmed, "/")
	}
	if trimmed == "" {
		return "", fmt.Errorf("%w: empty entry name", ErrUnsafeArchivePath)
	}
	for _, seg := range strings.Split(trimmed, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return "", fmt.Errorf("%w: disallowed path segment in %q", ErrUnsafeArchivePath, raw)
		}
	}
	cleaned := path.Clean(trimmed)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.HasPrefix(cleaned, "/") {
		return "", fmt.Errorf("%w: unsafe normalized path %q", ErrUnsafeArchivePath, raw)
	}
	return cleaned, nil
}

func validateRelativePath(rel string) error {
	if rel == "" || strings.ContainsRune(rel, '\x00') || strings.ContainsRune(rel, '\\') || strings.HasPrefix(rel, "/") {
		return fmt.Errorf("%w: invalid relative path %q", ErrUnsafeArchivePath, rel)
	}
	for _, seg := range strings.Split(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return fmt.Errorf("%w: disallowed relative path segment in %q", ErrUnsafeArchivePath, rel)
		}
	}
	return nil
}

func joinContainedPath(absRoot string, cleanSlashPath string) (string, error) {
	target := filepath.Join(absRoot, filepath.FromSlash(cleanSlashPath))
	rel, err := filepath.Rel(absRoot, target)
	if err != nil {
		return "", fmt.Errorf("%w: resolve path containment: %w", ErrUnsafeArchivePath, err)
	}
	if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", fmt.Errorf("%w: path escapes destination root", ErrUnsafeArchivePath)
	}
	return target, nil
}

func restoreAttachments(srcDir string, dstDir string, files []AttachmentFileManifest) (int, error) {
	if len(files) == 0 {
		return 0, nil
	}
	if strings.TrimSpace(dstDir) == "" {
		return 0, errors.New("backup: attachments destination directory is required to restore attachments")
	}

	if err := os.MkdirAll(dstDir, 0o700); err != nil {
		return 0, fmt.Errorf("backup: create attachments destination directory: %w", err)
	}
	absDstDir, err := filepath.Abs(dstDir)
	if err != nil {
		return 0, fmt.Errorf("backup: resolve attachments destination directory: %w", err)
	}

	restored := 0
	for _, af := range files {
		if err := validateRelativePath(af.Path); err != nil {
			return restored, err
		}
		srcPath, err := joinContainedPath(srcDir, af.Path)
		if err != nil {
			return restored, err
		}
		dstPath, err := joinContainedPath(absDstDir, af.Path)
		if err != nil {
			return restored, err
		}

		if existing, statErr := os.Lstat(dstPath); statErr == nil && existing.Mode()&os.ModeSymlink != 0 {
			return restored, fmt.Errorf("%w: destination attachment path %q is a symlink", ErrUnsupportedArchiveEntry, af.Path)
		}
		if err := os.MkdirAll(filepath.Dir(dstPath), 0o700); err != nil {
			return restored, fmt.Errorf("backup: create attachment parent directory: %w", err)
		}
		if err := copyVerifiedAttachment(srcPath, dstPath, af); err != nil {
			return restored, err
		}
		restored++
	}
	return restored, nil
}

func copyVerifiedAttachment(srcPath string, dstPath string, expected AttachmentFileManifest) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("backup: open extracted attachment %q: %w", expected.Path, err)
	}
	defer func() { _ = src.Close() }()

	tmpFile, err := os.CreateTemp(filepath.Dir(dstPath), ".restore-*")
	if err != nil {
		return fmt.Errorf("backup: create temp attachment file: %w", err)
	}
	tmpPath := tmpFile.Name()
	success := false
	defer func() {
		if !success {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	if chmodErr := tmpFile.Chmod(0o600); chmodErr != nil {
		return fmt.Errorf("backup: chmod temp attachment file: %w", chmodErr)
	}

	h := sha256.New()
	written, err := io.Copy(io.MultiWriter(tmpFile, h), src)
	if err != nil {
		return fmt.Errorf("backup: copy attachment %q: %w", expected.Path, err)
	}
	if closeErr := tmpFile.Close(); closeErr != nil {
		return fmt.Errorf("backup: close temp attachment file: %w", closeErr)
	}

	actualSHA := hex.EncodeToString(h.Sum(nil))
	if written != expected.SizeBytes || !strings.EqualFold(actualSHA, expected.SHA256) {
		return fmt.Errorf("%w: attachment %q verification failed during restore", ErrChecksumMismatch, expected.Path)
	}

	if renameErr := os.Rename(tmpPath, dstPath); renameErr != nil {
		return fmt.Errorf("backup: replace attachment %q: %w", expected.Path, renameErr)
	}
	success = true
	return nil
}
