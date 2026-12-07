//go:build ignore

// Extract a bounded native-resolution crop from a repository-supplied PGDA
// candidate. Byte identity is recorded; only known hashes have a prior publisher comparison.
// Run via: go run scripts/curate-local-lola.go -site Site01 -lat -89.5 -lon 222 -radius 1
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"time"

	"chandra/backend/geotiff"
	"chandra/backend/lola"
	"chandra/backend/terrain"
)

func main() {
	site := flag.String("site", "", "Site01, Site04, Site07, Site11, Site20 or Site23")
	lat := flag.Float64("lat", -89.5, "planetocentric latitude")
	lon := flag.Float64("lon", 222, "east longitude")
	radius := flag.Float64("radius", 1, "crop radius in km, 0.5–2")
	output := flag.String("output", "", "output directory")
	root := flag.String("source-root", "", "source directory; defaults to the repository location for the site")
	center := flag.Bool("center", false, "use the raster centre as the crop centre (not an official landing point)")
	flag.Parse()
	if (*site != "Site01" && *site != "Site04" && *site != "Site07" && *site != "Site11" && *site != "Site20" && *site != "Site23") || math.IsNaN(*radius) || math.IsInf(*radius, 0) || *radius < .5 || *radius > 2 || *output == "" {
		panic("provide a known site, radius 0.5–2 km and output directory")
	}
	name := *site + "_final_adj_5mpp_surf.tif"
	if *root == "" {
		*root = "data/regional-lola-5m"
		if *site == "Site01" || *site == "Site04" {
			*root = "chandra-data/lola-5m"
		}
	}
	path := filepath.Join(*root, *site, name)
	f, err := os.Open(path)
	if err != nil {
		panic(err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		panic(err)
	}
	hash := sha256.New()
	if _, err = io.Copy(hash, f); err != nil {
		panic(err)
	}
	sourceHash := hex.EncodeToString(hash.Sum(nil))
	tif, err := geotiff.Open(f, info.Size())
	if err != nil {
		panic(err)
	}
	assumptions := map[string]any{"vertical_unit": "m", "value_kind": "elevation", "elevation_reference": "LOLA surface height relative to 1737.4 km lunar reference sphere; source metadata requires review", "elevation_reference_radius_m": 1737400.0, "lunar_reference_frame": "MOON_ME (JPL DE421)"}
	d, err := terrain.Inspect(tif, assumptions, name)
	if err != nil {
		panic(err)
	}
	defer d.Close()
	if *center {
		col, row := float64(tif.Width)/2, float64(tif.Height)/2
		x := d.GT[0] + col*d.GT[1] + row*d.GT[2]
		y := d.GT[3] + col*d.GT[4] + row*d.GT[5]
		lo, la, ok := d.CRS.Inverse(x, y)
		if !ok {
			panic("raster centre cannot be converted to lunar coordinates")
		}
		*lat, *lon = la, lo
	}
	plan, err := lola.PlanSubset(d, *lat, *lon, *radius)
	if err != nil {
		panic(err)
	}
	p := lola.Product{ID: "pgda78-" + *site + "-5m-surface", URL: "https://pgda.gsfc.nasa.gov/data/LOLA_5mpp/" + *site + "/" + name, ProductPage: "https://pgda.gsfc.nasa.gov/products/78", Provider: "NASA GSFC PGDA / LRO LOLA", NominalResolutionM: 5, CoverageNote: "Small repository-derived crop; missing terrain outside crop remains unknown.", Assumptions: assumptions}
	now := time.Now().UTC()
	sub, err := lola.Extract(d, plan, p, now, map[string]any{})
	if err != nil {
		panic(err)
	}
	prov := sub.Config["subset_provenance"].(map[string]any)
	delete(prov, "downloaded_utc")
	prov["extracted_utc"] = now.Format(time.RFC3339)
	prov["source_sha256"] = sourceHash
	prov["source_authentication"] = "Source bytes came from repository main; no publisher byte comparison has been recorded for this hash."
	verified := map[string]string{"Site01": "3ba7b97cb00a2bcf21189c3aeb535f65afc21207154ab9f0d43c5bdc1f7e747e", "Site04": "38ff70dbdf2f066c2cfa94a646c3a59d653ce7f6b4528b15fc1b43ee397ce758"}
	if sourceHash == verified[*site] {
		prov["source_authentication"] = "Source SHA-256 matched the complete NASA PGDA surface file in Actions run 47778271225; this is byte identity, not scientific validation."
	}
	prov["citation"] = "Barker et al. (2021), Planetary and Space Science 203, 105119, doi:10.1016/j.pss.2020.105119"
	if err = os.MkdirAll(*output, 0755); err != nil {
		panic(err)
	}
	raster := filepath.Join(*output, *site+"-subset.tif")
	config := filepath.Join(*output, *site+"-subset.json")
	bytes, err := json.MarshalIndent(sub.Config, "", "  ")
	if err != nil {
		panic(err)
	}
	if err = os.WriteFile(raster, sub.TIFF, 0644); err != nil {
		panic(err)
	}
	if err = os.WriteFile(config, append(bytes, '\n'), 0644); err != nil {
		panic(err)
	}
	fmt.Printf("source=%s sha256=%s\ncentre_latitude=%.8f centre_longitude=%.8f radius_km=%.3f\nwindow=%v crop=%d bytes sha256=%s\nfiles=%s %s\n", path, sourceHash, *lat, *lon, *radius, plan.Window, len(sub.TIFF), sub.SHA256, raster, config)
}
