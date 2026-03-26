const COVERAGE_SUPPLEMENTAL_COUNTRY_LIST = typeof SUPPLEMENTAL_COUNTRIES === 'undefined'
  ? []
  : SUPPLEMENTAL_COUNTRIES;
const COVERAGE_SUPPLEMENTAL_SONG_LIST = typeof SUPPLEMENTAL_SONGS === 'undefined'
  ? []
  : SUPPLEMENTAL_SONGS;
const COVERAGE_SUPPLEMENTAL_STATION_SOURCES = typeof SUPPLEMENTAL_STATION_SOURCES === 'undefined'
  ? {}
  : SUPPLEMENTAL_STATION_SOURCES;
const COVERAGE_BASE_STATION_KEY_SET = new Set(
  SONGS.map(song => coverageStationKey(song.country, song.year))
);
const COVERAGE_COUNTRIES_ALL = coverageMergeCountries(COUNTRIES, COVERAGE_SUPPLEMENTAL_COUNTRY_LIST);
const COVERAGE_SONGS_ALL = SONGS.concat(
  COVERAGE_SUPPLEMENTAL_SONG_LIST.filter(
    song => !COVERAGE_BASE_STATION_KEY_SET.has(coverageStationKey(song.country, song.year))
  )
);

document.addEventListener('DOMContentLoaded', () => {
  renderCoverage();
  renderCoverageSources();
});

function renderCoverage() {
  const countryByCode = new Map(COVERAGE_COUNTRIES_ALL.map(country => [country.code, country]));
  const counts = new Map();
  const yearSet = new Set();
  const countrySet = new Set();

  COVERAGE_SONGS_ALL.forEach(song => {
    const key = coverageStationKey(song.country, song.year);
    counts.set(key, (counts.get(key) || 0) + 1);
    yearSet.add(song.year);
    countrySet.add(song.country);
  });

  const years = [...yearSet].sort((a, b) => a - b);
  const countries = [...countrySet].sort((leftCode, rightCode) => {
    const leftName = countryByCode.get(leftCode)?.name || leftCode;
    const rightName = countryByCode.get(rightCode)?.name || rightCode;
    return leftName.localeCompare(rightName);
  });

  const container = document.getElementById('coverage-table');
  container.innerHTML = '';

  if (!years.length || !countries.length) {
    container.textContent = 'No coverage data found.';
    return;
  }

  container.style.setProperty('--coverage-columns', String(years.length));

  container.appendChild(buildCornerCell());
  years.forEach(year => {
    container.appendChild(buildYearHeaderCell(year, years[0], years[years.length - 1]));
  });

  countries.forEach(countryCode => {
    const country = countryByCode.get(countryCode);
    container.appendChild(buildCountryCell(countryCode, country, counts));

    years.forEach(year => {
      const count = counts.get(coverageStationKey(countryCode, year)) || 0;
      container.appendChild(buildCoverageCell(countryCode, year, count));
    });
  });

  const stationCount = counts.size;
  const songCount = COVERAGE_SONGS_ALL.length;
  document.getElementById('coverage-summary').textContent =
    `${countries.length} countries, ${years.length} years, ${stationCount} stations, ${songCount.toLocaleString()} songs`;
}

function buildCornerCell() {
  const cell = document.createElement('div');
  cell.className = 'coverage-corner';
  cell.textContent = 'Country';
  return cell;
}

function buildYearHeaderCell(year, firstYear, lastYear) {
  const cell = document.createElement('div');
  cell.className = 'coverage-year';
  const shouldLabel = year === firstYear || year === lastYear || year % 5 === 0;
  cell.textContent = shouldLabel ? String(year) : '';
  cell.title = String(year);
  return cell;
}

function buildCountryCell(countryCode, country, counts) {
  const cell = document.createElement('div');
  cell.className = 'coverage-country';
  const name = country?.name || countryCode;
  const stationCount = [...counts.keys()].filter(key => key.startsWith(`${countryCode}-`)).length;
  cell.textContent = name;
  cell.title = `${name}: ${stationCount} years`;
  return cell;
}

function buildCoverageCell(countryCode, year, count) {
  const href = count ? `index.html#${encodeURIComponent(countryCode)}/${year}` : null;
  const cell = document.createElement(href ? 'a' : 'div');
  cell.className = `coverage-cell ${coverageCountClass(count)}`;
  cell.title = `${countryCode} ${year}: ${count} entr${count === 1 ? 'y' : 'ies'}`;

  if (href) {
    cell.href = href;
    cell.setAttribute('aria-label', `${countryCode} ${year}: ${count} entries`);
  } else {
    cell.setAttribute('aria-hidden', 'true');
  }

  return cell;
}

function coverageCountClass(count) {
  if (count === 0) return 'coverage-cell-empty';
  if (count === 1) return 'coverage-cell-low';
  if (count < 10) return 'coverage-cell-mid';
  if (count < 50) return 'coverage-cell-high';
  return 'coverage-cell-max';
}

function coverageMergeCountries(baseCountries, extraCountries) {
  const merged = [...baseCountries];
  const seen = new Set(baseCountries.map(country => country.code));

  extraCountries.forEach(country => {
    if (seen.has(country.code)) return;
    seen.add(country.code);
    merged.push(country);
  });

  return merged;
}

function coverageStationKey(countryCode, year) {
  return `${countryCode}-${year}`;
}

function renderCoverageSources() {
  const list = document.getElementById('coverage-sources');
  if (!list) return;

  const countryByCode = new Map(COVERAGE_COUNTRIES_ALL.map(country => [country.code, country]));
  const groupedSources = countrySourceGroups(countryByCode);

  list.innerHTML = '';
  groupedSources.forEach(group => {
    const item = document.createElement('li');
    item.className = 'coverage-source-group';
    item.innerHTML =
      `<div class="coverage-source-country">${coverageEsc(group.countryName)}</div>` +
      `<div class="coverage-source-lines">` +
      group.sources.map(source => (
        `<div class="coverage-source-line">` +
          `<a href="${coverageEsc(source.url)}" target="_blank" rel="noopener noreferrer">${coverageEsc(source.label)}</a>` +
          (source.metric ? ` — ${coverageEsc(source.metric)}` : '') +
        `</div>`
      )).join('') +
      `</div>`;
    list.appendChild(item);
  });
}

function countrySourceGroups(countryByCode) {
  const grouped = new Map();
  const baseCountryCodes = new Set(SONGS.map(song => song.country));

  baseCountryCodes.forEach(countryCode => {
    if (!grouped.has(countryCode)) grouped.set(countryCode, []);
    grouped.get(countryCode).push({
      label: 'tsort.info',
      url: 'https://tsort.info/music/charts.htm',
      metric: 'Historical chart data compiled from tsort.info.',
    });
  });

  Object.entries(COVERAGE_SUPPLEMENTAL_STATION_SOURCES).forEach(([stationKey, source]) => {
    const [countryCode] = stationKey.split('-');
    if (!grouped.has(countryCode)) grouped.set(countryCode, []);
    grouped.get(countryCode).push(source);
  });

  return [...grouped.entries()]
    .map(([countryCode, sources]) => {
      const seen = new Set();
      const uniqueSources = [];

      sources.forEach(source => {
        const key = `${source.label}|||${source.url}|||${source.metric || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        uniqueSources.push(source);
      });

      return {
        countryCode,
        countryName: countryByCode.get(countryCode)?.name || countryCode,
        sources: uniqueSources.sort((left, right) => left.label.localeCompare(right.label)),
      };
    })
    .sort((left, right) => left.countryName.localeCompare(right.countryName));
}

function coverageEsc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
