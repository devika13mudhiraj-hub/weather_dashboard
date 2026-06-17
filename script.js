const searchForm = document.getElementById('searchForm');
const cityInput = document.getElementById('cityInput');
const cityOptions = document.getElementById('cityOptions');
const locationButton = document.getElementById('locationButton');
const statusMessage = document.getElementById('statusMessage');
const weatherCard = document.getElementById('weatherCard');
const cityNameElem = document.getElementById('cityName');
const locationInfoElem = document.getElementById('locationInfo');
const updatedTimeElem = document.getElementById('updatedTime');
const temperatureValue = document.getElementById('temperatureValue');
const humidityValue = document.getElementById('humidityValue');
const windValue = document.getElementById('windValue');
const weatherDetails = document.getElementById('weatherDetails');
let suggestionAbortController = null;

searchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const city = cityInput.value.trim();
  if (!city) {
    updateStatus('Please enter a city name.');
    return;
  }

  await loadWeatherForCity(city);
});

locationButton.addEventListener('click', async () => {
  await loadWeatherByLiveLocation();
});

cityInput.addEventListener('input', debounce(async () => {
  const query = cityInput.value.trim();
  if (query.length < 2) {
    clearCityOptions();
    return;
  }

  try {
    await populateCityOptions(query);
  } catch (error) {
    // Ignore autocomplete failures; the primary search should still work.
  }
}, 300));

async function loadWeatherForCity(city) {
  try {
    showLoading(`Looking up weather data for ${city}...`);
    const location = await geocodeCity(city);
    const weather = await fetchWeather(location.latitude, location.longitude, location.timezone);
    renderWeather(location, weather);
    updateStatus('Weather data loaded successfully.');
  } catch (error) {
    handleError(error);
  }
}

async function geocodeCity(city) {
  const normalizedQuery = city.trim();
  const parts = normalizedQuery.split(',').map((part) => part.trim()).filter(Boolean);
  const baseQuery = parts[0];
  const filterTerms = parts.slice(1).map((part) => part.toLowerCase());

  const endpoint = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(baseQuery)}&count=20&language=en&format=json`;
  const response = await fetchWithTimeout(endpoint);
  if (!response.ok) {
    throw new Error(`Geocoding request failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data.results || data.results.length === 0) {
    throw new Error(`No matching location found for "${city}".`);
  }

  const match = filterTerms.length
    ? data.results.find((result) => {
        const searchable = [result.name, result.admin1, result.admin2, result.country]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return filterTerms.every((term) => searchable.includes(term));
      })
    : null;

  const result = match || data.results[0];
  return {
    name: result.name,
    country: result.country,
    latitude: result.latitude,
    longitude: result.longitude,
    timezone: result.timezone,
    admin: result.admin1 || result.admin2 || '',
  };
}

async function loadWeatherByLiveLocation() {
  if (!navigator.geolocation) {
    updateStatus('Geolocation is not supported by your browser.');
    return;
  }

  // Geolocation requires a secure context (HTTPS) or localhost. When opening
  // the file over file:// or an insecure origin, browsers will block location.
  if (location.protocol === 'file:' || (location.protocol !== 'https:' && !/^(localhost|127\.|0:0:0:0:0:0:0:1)$/.test(location.hostname))) {
    updateStatus('Geolocation requires a secure context (HTTPS) or localhost. Serve the app via http://localhost or HTTPS and try again.');
    return;
  }

  showLoading('Detecting your current location...');

  try {
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 15000,
      });
    });

    const { latitude, longitude } = position.coords;
    const location = await reverseGeocodeLocation(latitude, longitude);
    const weather = await fetchWeather(latitude, longitude, location.timezone || 'auto');
    renderWeather(location, weather);
    updateStatus('Weather data loaded from your current location.');
  } catch (error) {
    handleGeolocationError(error);
  }
}

async function reverseGeocodeLocation(latitude, longitude) {
  // Try Open-Meteo reverse geocoding first; if CORS blocks or no result,
  // fall back to OpenStreetMap's Nominatim reverse API which permits browser requests.
  try {
    const endpoint = `https://geocoding-api.open-meteo.com/v1/reverse?latitude=${latitude}&longitude=${longitude}&language=en&count=1&format=json`;
    const response = await fetchWithTimeout(endpoint);
    if (response.ok) {
      const data = await response.json();
      if (data.results && data.results.length > 0) {
        const result = data.results[0];
        return {
          name: result.name || 'Current location',
          country: result.country || '',
          latitude,
          longitude,
          timezone: result.timezone || 'auto',
          admin: result.admin1 || result.admin2 || '',
        };
      }
    }
  } catch (e) {
    // fall through to Nominatim
  }

  // Nominatim fallback
  try {
    const nomUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&format=json&zoom=10&addressdetails=1`;
    const r2 = await fetchWithTimeout(nomUrl, { timeoutMs: 8000, headers: { 'User-Agent': 'weather-dashboard-example' } });
    if (r2.ok) {
      const d = await r2.json();
      const addr = d.address || {};
      const name = d.display_name || addr.city || addr.town || addr.village || 'Current location';
      return {
        name,
        country: addr.country || '',
        latitude,
        longitude,
        timezone: 'auto',
        admin: addr.state || addr.county || '',
      };
    }
  } catch (e) {
    // ignore and return a generic location below
  }

  return {
    name: 'Current location',
    country: '',
    latitude,
    longitude,
    timezone: 'auto',
    admin: '',
  };
}

function handleGeolocationError(error) {
  weatherCard.classList.add('hidden');
  // Show a helpful message then attempt an IP-based fallback for approximate location
  if (error && error.code) {
    if (error.code === 1) {
      updateStatus('Permission denied. Attempting approximate location via IP...');
    } else if (error.code === 2) {
      updateStatus('Unable to determine your location. Attempting IP-based fallback...');
    } else if (error.code === 3) {
      updateStatus('Location request timed out. Attempting IP-based fallback...');
    }
  } else {
    updateStatus('Geolocation failed. Attempting approximate location via IP...');
  }

  attemptIPGeolocation().catch((err) => {
    if (err && err.message) {
      updateStatus(err.message);
    } else {
      updateStatus('Unable to determine location. Serve over HTTPS or allow location access.');
    }
  });
}

async function attemptIPGeolocation() {
  showLoading('Fetching approximate location from IP...');
  try {
    const ipLoc = await getLocationByIP();
    if (!ipLoc || !ipLoc.latitude || !ipLoc.longitude) {
      throw new Error('IP-based location unavailable.');
    }

    const latitude = parseFloat(ipLoc.latitude);
    const longitude = parseFloat(ipLoc.longitude);
    const location = await reverseGeocodeLocation(latitude, longitude);
    const weather = await fetchWeather(latitude, longitude, location.timezone || 'auto');
    renderWeather(location, weather);
    updateStatus('Approximate weather loaded using IP-based location.');
  } catch (err) {
    throw err;
  }
}

async function getLocationByIP() {
  // Try ipapi.co first (CORS-friendly), then ipwho.is as a fallback
  try {
    const r = await fetchWithTimeout('https://ipapi.co/json/', { timeoutMs: 8000 });
    if (r.ok) {
      const d = await r.json();
      return {
        latitude: d.latitude || d.lat,
        longitude: d.longitude || d.lon,
        country: d.country_name || d.country,
        region: d.region,
        city: d.city,
      };
    }
  } catch (e) {
    // continue to ipwho.is
  }

  // Fallback to ipwho.is
  const endpoint = 'https://ipwho.is/';
  const response = await fetchWithTimeout(endpoint, { timeoutMs: 8000 });
  if (!response.ok) {
    throw new Error('IP geolocation failed.');
  }
  const data = await response.json();
  if (data && data.success === false) {
    throw new Error(data.message || 'IP geolocation service returned an error.');
  }

  return {
    latitude: data.latitude,
    longitude: data.longitude,
    country: data.country,
    region: data.region,
    city: data.city,
  };
}

async function fetchWeather(latitude, longitude, timezone) {
  const endpoint = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true&hourly=relativehumidity_2m&temperature_unit=celsius&windspeed_unit=ms&timezone=${encodeURIComponent(timezone)}`;

  const response = await fetchWithTimeout(endpoint);
  if (!response.ok) {
    throw new Error(`Weather API request failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data.current_weather) {
    throw new Error('Live weather data is unavailable from the weather service.');
  }

  const humidityIndex = data.hourly.time.indexOf(data.current_weather.time);
  const humidity = humidityIndex >= 0 ? data.hourly.relativehumidity_2m[humidityIndex] : null;

  return {
    temperature: data.current_weather.temperature,
    windspeed: data.current_weather.windspeed,
    humidity,
    description: data.current_weather.weathercode,
    timestamp: data.current_weather.time,
  };
}

async function populateCityOptions(query) {
  if (suggestionAbortController) {
    suggestionAbortController.abort();
  }

  suggestionAbortController = new AbortController();
  const endpoint = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=10&language=en&format=json`;

  const response = await fetchWithTimeout(endpoint, { signal: suggestionAbortController.signal });
  if (!response.ok) {
    throw new Error('Unable to load city suggestions.');
  }

  const data = await response.json();
  if (!data.results || data.results.length === 0) {
    clearCityOptions();
    return;
  }

  const options = data.results.map((result) => {
    const label = result.admin1 ? `${result.name}, ${result.admin1}, ${result.country}` : `${result.name}, ${result.country}`;
    return label;
  });

  updateCityOptions(options);
}

function updateCityOptions(options) {
  cityOptions.innerHTML = options
    .map((option) => `<option value="${option}"></option>`)
    .join('');
}

function clearCityOptions() {
  cityOptions.innerHTML = '';
}

async function fetchWithTimeout(resource, options = {}) {
  const { signal: userSignal, timeoutMs, ...rest } = options;
  const timeout = typeof timeoutMs === 'number' ? timeoutMs : 10000;

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), timeout);

  // If the caller provided a signal, forward its aborts to our controller so
  // the fetch will abort when either the caller or the timeout triggers.
  let removeListener = null;
  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort();
    } else {
      const onAbort = () => controller.abort();
      try {
        userSignal.addEventListener('abort', onAbort);
        removeListener = () => userSignal.removeEventListener('abort', onAbort);
      } catch (e) {
        // Some signals may not support addEventListener; ignore in that case.
      }
    }
  }

  try {
    return await fetch(resource, { ...rest, signal: controller.signal });
  } finally {
    clearTimeout(to);
    if (removeListener) removeListener();
  }
}

function renderWeather(location, weather) {
  weatherCard.classList.remove('hidden');
  cityNameElem.textContent = `${location.name}, ${location.country}`;
  locationInfoElem.textContent = location.admin ? `${location.admin} • ${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}` : `${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}`;
  updatedTimeElem.textContent = `Updated: ${formatTimestamp(weather.timestamp)}`;
  temperatureValue.textContent = weather.temperature.toFixed(1);
  humidityValue.textContent = weather.humidity !== null ? weather.humidity.toFixed(0) : '--';
  windValue.textContent = weather.windspeed.toFixed(1);

  weatherDetails.innerHTML = `
    <p>The dashboard is using <strong>real-time data</strong> from the Open-Meteo REST API.</p>
    <p>Current weather code: <strong>${weather.description}</strong>. Humidity values are pulled from hourly observations to align with the reported timestamp.</p>
  `;
}

function formatTimestamp(timestamp) {
  const date = new Date(timestamp.replace(' ', 'T'));
  return date.toLocaleString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

function updateStatus(message) {
  statusMessage.textContent = message;
}

function showLoading(message) {
  statusMessage.textContent = message;
}

function handleError(error) {
  weatherCard.classList.add('hidden');
  if (error.name === 'AbortError') {
    updateStatus('The request timed out. Please try again.');
  } else {
    updateStatus(error.message || 'Unable to load weather data.');
  }
}
