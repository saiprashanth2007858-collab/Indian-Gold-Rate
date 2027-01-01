const express = require("express");
const path = require("path");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

const cache = new Map();
const CACHE_TIME = 10 * 60 * 1000;

const TN_CITIES = new Set([
    "chennai", "coimbatore", "madurai", "salem", "trichy",
    "tirunelveli", "pollachi", "erode", "tiruppur", "thanjavur", "vellore"
]);

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (req, res) => {
    res.status(200).send("OK");
});

app.get("/api/rates", async (req, res) => {
    const city = String(req.query.city || "Chennai").trim();

    if (!city || city.length > 60) {
        return res.status(400).json({ error: "Invalid city" });
    }

    if (!process.env.METALS_API_KEY) {
        return res.status(500).json({ error: "METALS_API_KEY is missing in Render Environment Variables" });
    }

    const isTN = TN_CITIES.has(city.toLowerCase());
    const cacheKey = isTN ? "tamil_nadu_benchmark" : city.toLowerCase();
    const apiCity = isTN ? "Chennai" : city;

    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.time < CACHE_TIME) {
        return res.json({ ...cached.data, city });
    }

    try {
        const headers = {
            "x-api-key": process.env.METALS_API_KEY,
            "Accept": "application/json"
        };
        const base = "https://workspace.nebulaapi.com";

        const [goldResponse, silverResponse] = await Promise.all([
            fetch(`${base}/gold_price?city=${encodeURIComponent(apiCity)}`, {
                headers,
                signal: AbortSignal.timeout(8000)
            }),
            fetch(`${base}/silver_price?city=${encodeURIComponent(apiCity)}`, {
                headers,
                signal: AbortSignal.timeout(8000)
            })
        ]);

        if (!goldResponse.ok || !silverResponse.ok) {
            const goldErr = await goldResponse.text().catch(() => "");
            const silverErr = await silverResponse.text().catch(() => "");
            console.error("NebulaAPI error:", goldResponse.status, goldErr, silverResponse.status, silverErr);

            return res.status(502).json({
                error: `Upstream API error (${goldResponse.status}/${silverResponse.status})`,
                details: goldErr || silverErr
            });
        }

        const gold = await goldResponse.json();
        const silver = await silverResponse.json();

        const data = {
            city,
            gold: gold.prices,
            silver: silver.prices,
            date: gold.date,
            updatedAt: new Date().toISOString()
        };

        cache.set(cacheKey, { time: Date.now(), data });
        res.json(data);

    } catch (error) {
        console.error("Rate API error:", error);
        res.status(500).json({
            error: "Price service error: " + (error.cause?.code || error.message)
        });
    }
});

app.get("/api/live-config", async (req, res) => {
    try {
        let usdToInr = 85.50;
        const fxRes = await fetch("https://er-api.com", {
            signal: AbortSignal.timeout(5000)
        });
        if (fxRes.ok) {
            const fxData = await fxRes.json();
            if (fxData?.rates?.INR) {
                usdToInr = fxData.rates.INR;
            }
        }

        res.json({
            wsUrl: process.env.FINNHUB_API_KEY
                ? "wss://ws.finnhub.io?token=" + process.env.FINNHUB_API_KEY
                : null,
            usdToInr
        });
    } catch (err) {
        res.json({ wsUrl: null, usdToInr: 85.50 });
    }
});

const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Website running on port ${PORT}`);
});

server.keepAliveTimeout = 120 * 1000;
server.headersTimeout = 120 * 1000;
