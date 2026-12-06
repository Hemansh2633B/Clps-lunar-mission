// Package curated exposes small, reviewed, immutable datasets embedded at build
// time. It never writes to GitHub or treats runtime acquisitions as persistent.
package curated

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"sort"
)

//go:embed data/*
var embedded embed.FS

const maxBytes = 5 << 20

var validID = regexp.MustCompile(`^curated-[a-z0-9][a-z0-9-]{0,69}$`)
var validSHA = regexp.MustCompile(`^[a-f0-9]{64}$`)
var ErrNotFound = errors.New("curated dataset not found")

type Entry struct {
	ID      string         `json:"id"`
	File    string         `json:"file"`
	SHA256  string         `json:"sha256"`
	Options map[string]any `json:"options"`
}
type manifest struct {
	Version  int     `json:"version"`
	Datasets []Entry `json:"datasets"`
}

type Catalog struct {
	files   fs.FS
	entries map[string]Entry
}

// Load validates the complete manifest and every checksum before exposing any
// dataset. The ID namespace and fixed filename rule prevent traversal/shadowing.
func Load(files fs.FS) (*Catalog, error) {
	raw, err := fs.ReadFile(files, "data/manifest.json")
	if err != nil {
		return nil, err
	}
	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil || m.Version != 1 || m.Datasets == nil || len(m.Datasets) > 20 {
		return nil, errors.New("invalid curated dataset manifest")
	}
	c := &Catalog{files: files, entries: make(map[string]Entry)}
	var total int64
	for _, e := range m.Datasets {
		if !validID.MatchString(e.ID) || e.File != e.ID+".geotiff" || !validSHA.MatchString(e.SHA256) || e.Options == nil {
			return nil, errors.New("invalid curated dataset entry")
		}
		if _, ok := c.entries[e.ID]; ok {
			return nil, errors.New("duplicate curated dataset ID")
		}
		info, err := fs.Stat(files, "data/"+e.File)
		if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxBytes {
			return nil, fmt.Errorf("curated dataset %s missing or exceeds size limit", e.ID)
		}
		total += info.Size()
		if total > 10<<20 {
			return nil, errors.New("curated catalogue exceeds total size limit")
		}
		data, err := fs.ReadFile(files, "data/"+e.File)
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != e.SHA256 {
			return nil, fmt.Errorf("curated dataset %s checksum mismatch", e.ID)
		}
		c.entries[e.ID] = e
	}
	filesInDir, err := fs.ReadDir(files, "data")
	if err != nil {
		return nil, err
	}
	allowed := map[string]bool{"manifest.json": true}
	for _, e := range c.entries {
		allowed[e.File] = true
	}
	for _, f := range filesInDir {
		if !allowed[f.Name()] || f.IsDir() {
			return nil, errors.New("unlisted curated dataset file")
		}
	}
	return c, nil
}
func Embedded() (*Catalog, error) { return Load(embedded) }
func (c *Catalog) IDs() []string {
	ids := make([]string, 0, len(c.entries))
	for id := range c.entries {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}
func (c *Catalog) Get(id string) ([]byte, map[string]any, error) {
	e, ok := c.entries[id]
	if !ok {
		return nil, nil, ErrNotFound
	}
	data, err := fs.ReadFile(c.files, "data/"+e.File)
	if err != nil {
		return nil, nil, err
	}
	// Recheck integrity for injected/test filesystems and avoid mutating manifest options.
	sum := sha256.Sum256(data)
	if len(data) > maxBytes || hex.EncodeToString(sum[:]) != e.SHA256 {
		return nil, nil, errors.New("curated dataset checksum mismatch")
	}
	options := make(map[string]any, len(e.Options))
	for k, v := range e.Options {
		options[k] = v
	}
	options["curated_sha256"] = e.SHA256
	options["curation_note"] = "Repository-versioned raster; checksum verifies bytes, not scientific accuracy or provenance."
	return data, options, nil
}
