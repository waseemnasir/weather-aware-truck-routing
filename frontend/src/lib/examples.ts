import type { Place } from "../api/types";

export interface ExampleTrip {
  name: string;
  origin: Place;
  destination: Place;
}

const city = (label: string, lat: number, lon: number): Place => ({
  label,
  lat,
  lon,
  kind: "city",
});

/** Trips to try with one click, from the form or from the map. */
export const EXAMPLES: ExampleTrip[] = [
  {
    name: "Denver to Salt Lake City",
    origin: city("Denver, CO", 39.7392, -104.9903),
    destination: city("Salt Lake City, UT", 40.7608, -111.891),
  },
  {
    name: "Dallas to Chicago",
    origin: city("Dallas, TX", 32.7767, -96.797),
    destination: city("Chicago, IL", 41.8781, -87.6298),
  },
  {
    name: "Los Angeles to Phoenix",
    origin: city("Los Angeles, CA", 34.0522, -118.2437),
    destination: city("Phoenix, AZ", 33.4484, -112.074),
  },
];
