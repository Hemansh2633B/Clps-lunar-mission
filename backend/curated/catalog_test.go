package curated

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
	"testing/fstest"
)

func catalogFixture(t *testing.T, data []byte) fstest.MapFS {
	t.Helper()
	sum := sha256.Sum256(data)
	m := manifest{Version: 1, Datasets: []Entry{{ID: "curated-example", File: "curated-example.geotiff", SHA256: hex.EncodeToString(sum[:]), Options: map[string]any{"vertical_unit": "m"}}}}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{"data/manifest.json": {Data: raw}, "data/curated-example.geotiff": {Data: data}}
}
func TestCatalogIntegrityAndNamespace(t *testing.T) {
	files := catalogFixture(t, []byte("not a real raster"))
	c, err := Load(files)
	if err != nil {
		t.Fatal(err)
	}
	if ids := c.IDs(); len(ids) != 1 || ids[0] != "curated-example" {
		t.Fatalf("ids: %v", ids)
	}
	b, _, err := c.Get("curated-example")
	if err != nil || string(b) != "not a real raster" {
		t.Fatalf("get: %v", err)
	}
	if _, _, err = c.Get("../../other"); err != ErrNotFound {
		t.Fatalf("unsafe id: %v", err)
	}
	files["data/unreviewed.geotiff"] = &fstest.MapFile{Data: []byte("not listed")}
	if _, err = Load(files); err == nil {
		t.Fatal("unlisted file accepted")
	}
	delete(files, "data/unreviewed.geotiff")
	files["data/curated-example.geotiff"].Data = []byte("modified")
	if _, _, err = c.Get("curated-example"); err == nil {
		t.Fatal("modified raster accepted")
	}
	if _, err = Load(files); err == nil {
		t.Fatal("bad checksum accepted")
	}
}
func TestManifestInvalidEntriesFailClosed(t *testing.T) {
	for _, raw := range []string{
		`{"version":2,"datasets":[]}`, `{"version":1}`,
		`{"version":1,"datasets":[{"id":"curated-ok","file":"../secret.geotiff","sha256":"` + strings.Repeat("a", 64) + `","options":{}}]}`,
		`{"version":1,"datasets":[{"id":"curated-ok","file":"curated-ok.geotiff","sha256":"` + strings.Repeat("a", 64) + `","options":{}}]}`,
	} {
		if _, err := Load(fstest.MapFS{"data/manifest.json": {Data: []byte(raw)}}); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	if c, err := Embedded(); err != nil || c == nil {
		t.Fatalf("embedded catalogue: %v", err)
	}
}
