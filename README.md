# Weather Dashboard

A client-side dashboard that fetches live weather data for a city using the Open-Meteo public REST API.

## Features

- Fetch weather data using the Fetch API and `async/await`
- Comprehensive error handling for network failures and invalid cities
- Parses nested JSON and renders temperature, humidity, and wind speed
- Search weather by city name with live updates
- Track weather using your live browser location

## Run locally

1. Open `index.html` in a browser.
2. Enter a city name and click **Search**.
3. The dashboard will display the current temperature, humidity, and wind speed.

## Notes

- This dashboard uses the Open-Meteo geocoding API to resolve city names.
- No API key is required.

## Notes about location access

- Browsers only allow geolocation from secure contexts (HTTPS) or `localhost`.
- If you open `index.html` via `file://` the browser will block location access. Run a simple local server such as:

```bash
# Python 3
python -m http.server 8000

# then open http://localhost:8000 in your browser
```
