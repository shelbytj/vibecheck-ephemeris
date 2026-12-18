import express from "express";
import swisseph from "swisseph";

const app = express();
app.use(express.json());

// Configure Lahiri sidereal mode
swisseph.swe_set_sid_mode(swisseph.SE_SIDM_LAHIRI, 0, 0);

const PLANET_MAP = [
  { name: "Ravi", id: swisseph.SE_SUN },
  { name: "Chandra", id: swisseph.SE_MOON },
  { name: "Kuja", id: swisseph.SE_MARS },
  { name: "Budha", id: swisseph.SE_MERCURY },
  { name: "Guru", id: swisseph.SE_JUPITER },
  { name: "Shukra", id: swisseph.SE_VENUS },
  { name: "Shani", id: swisseph.SE_SATURN },
  { name: "Rahu", id: swisseph.SE_MEAN_NODE },
  { name: "Ketu", id: swisseph.SE_MEAN_NODE, offsetDeg: 180 },
];

const norm360 = (deg) => ((deg % 360) + 360) % 360;

// Health check route so Railway knows the server is running
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// Sidereal calculation route called by Supabase generate-reading
app.post("/sidereal", async (req, res) => {
  try {
    const requiredKey = process.env.EPHEMERIS_API_KEY;
    if (requiredKey) {
      const providedKey = req.header("x-ephemeris-key");
      if (providedKey !== requiredKey) {
        return res.status(401).json({ error: "Unauthorized" });
      }
    }

    const { isoUtc, lat, lng, hasExactTime } = req.body || {};
    const d = new Date(isoUtc);
    if (!isoUtc || Number.isNaN(d.getTime())) {
      return res.status(400).json({ error: "Invalid isoUtc" });
    }

    const hourDecimal =
      d.getUTCHours() +
      d.getUTCMinutes() / 60 +
      d.getUTCSeconds() / 3600 +
      d.getUTCMilliseconds() / 3600000;

    const jdUt = swisseph.swe_julday(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      d.getUTCDate(),
      hourDecimal,
      swisseph.SE_GREG_CAL
    );

    const flags = swisseph.SEFLG_SWIEPH | swisseph.SEFLG_SIDEREAL;
    const SIGN_NAMES = [
  "Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo",
  "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces",
];

const bodies = await Promise.all(
  PLANET_MAP.map((p) => new Promise((resolve, reject) => {
    swisseph.swe_calc_ut(jdUt, p.id, flags, (result) => {
      if (result.error || typeof result.longitude !== "number") {
        reject(new Error(result.error || `No longitude for ${p.name}`));
        return;
      }

      const siderealLon = norm360(
        result.longitude + (p.offsetDeg || 0)
      );
      const signIndex = Math.floor(siderealLon / 30);

      resolve({
        planet: p.name,
        siderealLon,
        sign: SIGN_NAMES[signIndex],
        degreeInSign: siderealLon % 30,
      });
    });
  }))
);

    let lagnaSiderealLon = null;
    if (hasExactTime && typeof lat === "number" && typeof lng === "number") {
      swisseph.swe_houses_ex(jdUt, swisseph.SEFLG_SIDEREAL, lat, lng, "P", (houses) => {
        if (houses && Array.isArray(houses.ascendant)) {
          lagnaSiderealLon = norm360(houses.ascendant[0]);
        } else if (typeof houses?.ascendant === "number") {
          lagnaSiderealLon = norm360(houses.ascendant);
        }
      });
    }
    const sunSign = bodies.find((body) => body.planet === "Ravi")?.sign;
const moonRashi = bodies.find((body) => body.planet === "Chandra")?.sign;

return res.json({ bodies, sunSign, moonRashi, lagnaSiderealLon });
    

  } catch (err) {
    return res.status(500).json({ error: err.message || "Ephemeris error" });
  }
});

const port = Number(process.env.PORT) || 8080;
app.listen(port, "0.0.0.0", () => {
  console.log(`Swiss Ephemeris service listening on port ${port}`);
});