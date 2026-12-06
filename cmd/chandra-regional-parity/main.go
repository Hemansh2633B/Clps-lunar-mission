// Synthetic mathematical cross-language parity helper, not a data provider.
package main

import (
	"chandra/backend/terrain"
	"encoding/json"
	"fmt"
	"os"
)

type vector struct{ Latitude, Longitude, Azimuth, Distance, Radius, Datum, Observer, Height float64 }

func main() {
	var inputs []vector
	if err := json.NewDecoder(os.Stdin).Decode(&inputs); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	out := make([]map[string]float64, 0, len(inputs))
	for _, v := range inputs {
		lat, lon := terrain.RegionalDestination(v.Latitude, v.Longitude, v.Azimuth, v.Distance, v.Radius)
		out = append(out, map[string]float64{"latitude": lat, "longitude": lon, "elevation": terrain.RegionalElevation(v.Radius, v.Datum, v.Observer, v.Distance, v.Height)})
	}
	if err := json.NewEncoder(os.Stdout).Encode(out); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
