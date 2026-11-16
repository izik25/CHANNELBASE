declare module "geoip-country" {
  interface GeoCountry {
    /** ISO-3166-1 alpha-2, e.g. "IL". */
    country: string;
  }
  const geoip: { lookup(ip: string): GeoCountry | null };
  export default geoip;
}
