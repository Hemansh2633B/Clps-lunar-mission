// Creates a synthetic mathematical GeoTIFF for browser/software tests only.
// It does not contain measured lunar data. Output is ignored by Git.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"chandra/backend/geotiff"
	"chandra/backend/lunarcrs"
)

func main() {
	dir := filepath.Join("node_modules", ".cache", "regional-fixture")
	if err := os.MkdirAll(dir, 0755); err != nil {
		panic(err)
	}
	path, err := filepath.Abs(filepath.Join(dir, "mathematical-fixture.tif"))
	if err != nil {
		panic(err)
	}
	f, err := os.Create(path)
	if err != nil {
		panic(err)
	}
	values := make([]float64, 512*512)
	for y := 245; y <= 267; y++ {
		for x := 320; x <= 326; x++ {
			values[y*512+x] = 1000
		}
	}
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, 1737400, -90, 0, -90)
	if err = geotiff.Write(f, geotiff.WriteOptions{Width: 512, Height: 512, BitsPerSample: 32, SampleFormat: geotiff.SampleFloat, Data: values, Geotransform: [6]float64{-128000, 500, 0, 128000, 0, -500}, GeoKeys: crs.GeoKeys()}); err != nil {
		panic(err)
	}
	if err = f.Close(); err != nil {
		panic(err)
	}
	config := map[string]any{"dem_path": path, "vertical_unit": "m", "value_kind": "elevation", "elevation_reference": "SYNTHETIC mathematical test fixture", "lunar_reference_frame": "MOON_ME DE421", "elevation_reference_radius_m": 1737400}
	b, err := json.MarshalIndent(config, "", "  ")
	if err != nil {
		panic(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "config.json"), b, 0644); err != nil {
		panic(err)
	}
	fmt.Println("Synthetic mathematical fixture written to", dir, "— NOT measured lunar data.")
}
