import express from "express";
import swisseph from "swisseph";

const app = express();
app.use(express.json({ limit: "32kb" }));

// Vedic calculation settings used by this service.
const SIDEREAL_MODE = swisseph.SE_SIDM_LAHIRI;
const HOUSE_SYSTEM = "W"; // Whole Sign. Use "P" for Placidus.

swisseph.swe_set_sid_mode(SIDEREAL_MODE, 0, 0);

const SIGN_NAMES = [
  "Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo",
  "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces",
];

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

const norm360 = (degrees) => ((degrees % 360) + 360) % 360;

function signFromLongitude(longitude) {
  const normalized = norm360(longitude);
  return SIGN_NAMES[Math.floor(normalized / 30)];
}

// The swisseph Node binding uses callbacks. Convert each callback into a
// Promise so the route waits for its result before sending the response.
function callbackResult(startCalculation, label) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} calculation timed out`));
    }, 10000);

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (error) reject(error);
      else resolve(result);
    };

    try {
      startCalculation((result) => {
        if (!result) {
          finish(new Error(`${label} returned no result`));
          return;
        }
        if (result.error) {
          finish(new Error(String(result.error)));
          return;
        }
        finish(null, result);
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

async function calculatePlanet(julianDayUt, planet, flags) {
  const result = await callbackResult(
    (callback) => {
      swisseph.swe_calc_ut(julianDayUt, planet.id, flags, callback);
    },
    planet.name,
  );

  if (typeof result.longitude !== "number" ||
      !Number.isFinite(result.longitude)) {
    throw new Error(`No valid longitude returned for ${planet.name}`);
  }

  const siderealLon = norm360(
    result.longitude + (planet.offsetDeg || 0),
  );
  const signIndex = Math.floor(siderealLon / 30);

  return {
    planet: planet.name,
    siderealLon,
    sign: SIGN_NAMES[signIndex],
    degreeInSign: siderealLon % 30,
  };
}

async function calculateAscendant(julianDayUt, lat, lng) {
  const houses = await callbackResult(
    (callback) => {
      swisseph.swe_houses_ex(
        julianDayUt,
        swisseph.SEFLG_SIDEREAL,
        lat,
        lng,
        HOUSE_SYSTEM,
        callback,
      );
    },
    "Ascendant",
  );

  // The Node binding returns a number here, not an array.
  const longitude = Number(houses.ascendant);
  if (!Number.isFinite(longitude)) {
    throw new Error("Swiss Ephemeris returned an invalid Ascendant longitude");
  }

  return norm360(longitude);
}

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.post("/sidereal", async (req, res) => {
  try {
    // Fail closed: the calculation endpoint must not be public without a key.
    const requiredKey = process.env.EPHEMERIS_API_KEY;
    if (!requiredKey) {
      console.error("EPHEMERIS_API_KEY is not configured");
      return res.status(500).json({ error: "Server key is not configured" });
    }

    if (req.header("x-ephemeris-key") !== requiredKey) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { isoUtc, lat, lng, hasExactTime } = req.body || {};

    if (typeof isoUtc !== "string" || !isoUtc.endsWith("Z")) {
      return res.status(400).json({
        error: "isoUtc must be a UTC timestamp ending in Z",
      });
    }

    const birthDate = new Date(isoUtc);
    if (Number.isNaN(birthDate.getTime())) {
      return res.status(400).json({ error: "Invalid isoUtc" });
    }

    if (typeof lat !== "number" || !Number.isFinite(lat) ||
        lat < -90 || lat > 90 ||
        typeof lng !== "number" || !Number.isFinite(lng) ||
        lng < -180 || lng > 180) {
      return res.status(400).json({
        error: "Valid numeric latitude and longitude are required",
      });
    }

    const exactTime = hasExactTime === true;

    const hourDecimal =
      birthDate.getUTCHours() +
      birthDate.getUTCMinutes() / 60 +
      birthDate.getUTCSeconds() / 3600 +
      birthDate.getUTCMilliseconds() / 3600000;

    const julianDayUt = swisseph.swe_julday(
      birthDate.getUTCFullYear(),
      birthDate.getUTCMonth() + 1,
      birthDate.getUTCDate(),
      hourDecimal,
      swisseph.SE_GREG_CAL,
    );

    const planetFlags =
      swisseph.SEFLG_SWIEPH | swisseph.SEFLG_SIDEREAL;

    const bodies = await Promise.all(
      PLANET_MAP.map((planet) =>
        calculatePlanet(julianDayUt, planet, planetFlags)
      ),
    );

    // An Ascendant is meaningful only when the time is known.
    const lagnaSiderealLon = exactTime
      ? await calculateAscendant(julianDayUt, lat, lng)
      : null;

    const sunSign = bodies.find((body) => body.planet === "Ravi")?.sign ?? null;
    const moonRashi =
      bodies.find((body) => body.planet === "Chandra")?.sign ?? null;
    const ascendantSign = lagnaSiderealLon === null
      ? null
      : signFromLongitude(lagnaSiderealLon);

    return res.json({
      siderealMode: "LAHIRI",
      houseSystem: HOUSE_SYSTEM,
      timePrecision: exactTime ? "exact_birth_time" : "local_noon_estimate",
      bodies,
      sunSign,
      moonRashi,
      lagnaSiderealLon,
      ascendantSign,
    });
  } catch (error) {
    console.error("Swiss Ephemeris calculation failed", {
      message: error instanceof Error ? error.message : String(error),
    });

    return res.status(500).json({ error: "Ephemeris calculation failed" });
  }
});

const port = Number(process.env.PORT) || 8080;

app.listen(port, "0.0.0.0", () => {
  console.log(`Swiss Ephemeris service listening on port ${port}`);
});