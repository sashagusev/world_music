const SUPPLEMENTAL_COUNTRY_LIST = typeof SUPPLEMENTAL_COUNTRIES === 'undefined'
  ? []
  : SUPPLEMENTAL_COUNTRIES;
const SUPPLEMENTAL_SONG_LIST = typeof SUPPLEMENTAL_SONGS === 'undefined' ? [] : SUPPLEMENTAL_SONGS;
const BASE_STATION_KEY_SET = new Set(SONGS.map(song => stationKey(song.country, song.year)));
const COUNTRIES_ALL = mergeCountries(COUNTRIES, SUPPLEMENTAL_COUNTRY_LIST);
const SONGS_ALL = SONGS.concat(
  SUPPLEMENTAL_SONG_LIST.filter(song => !BASE_STATION_KEY_SET.has(stationKey(song.country, song.year)))
);

const COUNTRY_BY_CODE = new Map(COUNTRIES_ALL.map(country => [country.code, country]));
const STATION_SONG_GROUPS = buildStationSongGroups();
const YEARLY_SONG_STATS = buildYearlySongStats(STATION_SONG_GROUPS);
const YEAR_COUNTRY_COVERAGE = buildYearCountryCoverage(STATION_SONG_GROUPS);
const STATION_SOURCE_MAP = new Map(
  Object.entries(typeof SUPPLEMENTAL_STATION_SOURCES === 'undefined' ? {} : SUPPLEMENTAL_STATION_SOURCES)
);
const STATIONS = buildStations(STATION_SONG_GROUPS);
const PLAYABLE_STATIONS = STATIONS.filter(station => songsHavePlayableVideo(station.songs));
const STATION_BY_KEY = new Map(STATIONS.map(station => [station.key, station]));

let currentStation = null;
let currentSongIndex = -1;
let playlist = [];
let isPlaying = false;
let lastStationKey = '';
let rankingMode = 'distinct';

let ytApiReadyPromise = null;
let ytPlayer = null;
let playerReadyResolve = null;
let playerReadyReject = null;
const playerReadyPromise = new Promise((resolve, reject) => {
  playerReadyResolve = resolve;
  playerReadyReject = reject;
});

document.addEventListener('DOMContentLoaded', () => {
  setupControls();
  setupSortControls();
  setupStationHeadingLinks();
  setupKeyboard();
  setupRankStrip();
  bootstrapYouTubePlayer();
  syncStationFromHash();
  window.addEventListener('hashchange', syncStationFromHash);
  window.addEventListener('resize', layoutRankStripDots);
});

function buildStationSongGroups() {
  const grouped = new Map();

  SONGS_ALL.forEach(song => {
    const key = stationKey(song.country, song.year);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(song);
  });

  return grouped;
}

function buildYearlySongStats(stationSongGroups) {
  const stats = new Map();

  stationSongGroups.forEach(songs => {
    const listLength = songs.length;

    songs.forEach((song, rankIndex) => {
      const key = yearlySongKey(song);
      if (!stats.has(key)) {
        stats.set(key, new Map());
      }
      stats.get(key).set(song.country, { rankIndex, listLength });
    });
  });

  return stats;
}

function buildYearCountryCoverage(stationSongGroups) {
  const coverage = new Map();

  stationSongGroups.forEach(songs => {
    if (!songs.length) return;
    const year = songs[0].year;
    coverage.set(year, (coverage.get(year) || 0) + 1);
  });

  return coverage;
}

function buildStations(stationSongGroups) {
  return [...stationSongGroups.entries()]
    .map(([key, songs]) => {
      const listLength = songs.length;
      const yearCountryCoverage = YEAR_COUNTRY_COVERAGE.get(songs[0].year) || 1;

      return {
        key,
        country: songs[0].country,
        year: songs[0].year,
        songs: songs.map((song, originalOrder) => {
          const stats = YEARLY_SONG_STATS.get(yearlySongKey(song)) || new Map();
          const countryCount = stats.size || 1;
          const currentRank = normalizedRank(originalOrder, listLength);
          const otherRanks = [...stats.entries()]
            .filter(([countryCode]) => countryCode !== song.country)
            .map(([, entry]) => normalizedRank(entry.rankIndex, entry.listLength));
          const otherAverageRank = otherRanks.length
            ? otherRanks.reduce((sum, value) => sum + value, 0) / otherRanks.length
            : 1;
          const rankContrast = otherRanks.length
            ? Math.max(0, otherAverageRank - currentRank)
            : 0;
          const normalizedRarity = yearCountryCoverage <= 1
            ? 1
            : 1 - ((countryCount - 1) / (yearCountryCoverage - 1));
          const distinctionScore = countryCount === 1
            ? 2
            : normalizedRarity + rankContrast;

          return {
            ...song,
            originalOrder,
            chartPosition: originalOrder + 1,
            countryCount,
            yearCountryCoverage,
            normalizedRarity,
            distinctionScore,
          };
        }),
      };
    });
}

function defaultStationSource() {
  return {
    label: 'tsort.info',
    url: 'https://tsort.info/music/charts.htm',
    metric: 'Historical chart data compiled from tsort.info.',
  };
}

function stationSourceFor(station) {
  if (!station) return null;
  return STATION_SOURCE_MAP.get(station.key) || defaultStationSource();
}

function normalizedRank(rankIndex, listLength) {
  if (listLength <= 1) return 0;
  return rankIndex / (listLength - 1);
}

function mergeCountries(baseCountries, extraCountries) {
  const merged = [...baseCountries];
  const seen = new Set(baseCountries.map(country => country.code));

  extraCountries.forEach(country => {
    if (seen.has(country.code)) return;
    seen.add(country.code);
    merged.push(country);
  });

  return merged;
}

function stationKey(countryCode, year) {
  return `${countryCode}-${year}`;
}

function yearlySongKey(song) {
  return `${song.year}|||${songFingerprint(song)}`;
}

function rankDistributionForSong(song) {
  const stats = YEARLY_SONG_STATS.get(yearlySongKey(song));
  if (!stats) return [];

  return [...stats.entries()]
    .map(([countryCode, entry]) => {
      const normalized = normalizedRank(entry.rankIndex, entry.listLength);
      const country = COUNTRY_BY_CODE.get(countryCode);

      return {
        countryCode,
        countryName: country?.name || countryCode,
        isFocal: countryCode === song.country,
        positionPercent: normalized * 100,
        scaleRank: Math.round(1 + (normalized * 99)),
        tooltip: `${country?.name || countryCode} · #${Math.round(1 + (normalized * 99))}`,
      };
    })
    .sort((a, b) => a.positionPercent - b.positionPercent || a.countryName.localeCompare(b.countryName));
}

function stationHashFor(countryCode, year) {
  const modeSuffix = rankingMode === 'chart' ? '/chart' : '';
  return `#${encodeURIComponent(countryCode)}/${year}${modeSuffix}`;
}

function setupRankStrip() {
  const rankStripEl = document.getElementById('current-song-rank-strip');
  if (!rankStripEl) return;

  rankStripEl.addEventListener('click', event => {
    const dot = event.target.closest('.rank-strip-dot');
    if (!dot) return;

    const countryCode = dot.getAttribute('data-country');
    const year = Number.parseInt(dot.getAttribute('data-year') || '', 10);
    if (!countryCode || Number.isNaN(year)) return;

    const station = STATION_BY_KEY.get(stationKey(countryCode, year));
    if (!station) return;

    event.preventDefault();
    setStation(station, { updateHash: true });
  });
}

function layoutRankStripDots() {
  const rankStripEl = document.getElementById('current-song-rank-strip');
  const lineEl = rankStripEl?.querySelector('.rank-strip-line');
  if (!lineEl) return;

  const dots = [...lineEl.querySelectorAll('.rank-strip-dot')];
  if (!dots.length) return;

  const width = lineEl.clientWidth;
  if (!width) return;

  const minGapPx = 10;
  const halfDot = 4;
  const minX = halfDot;
  const maxX = Math.max(minX, width - halfDot);
  const sortedDots = dots
    .map(dot => ({
      dot,
      desiredX: minX + ((Number(dot.dataset.positionPercent) / 100) * (maxX - minX)),
    }))
    .sort((a, b) => a.desiredX - b.desiredX);

  sortedDots.forEach((entry, index) => {
    const previous = sortedDots[index - 1];
    entry.x = previous ? Math.max(entry.desiredX, previous.x + minGapPx) : entry.desiredX;
  });

  const overflow = sortedDots[sortedDots.length - 1].x - maxX;
  if (overflow > 0) {
    sortedDots[sortedDots.length - 1].x -= overflow;
    for (let index = sortedDots.length - 2; index >= 0; index -= 1) {
      sortedDots[index].x = Math.min(
        sortedDots[index].x,
        sortedDots[index + 1].x - minGapPx
      );
    }
  }

  const underflow = minX - sortedDots[0].x;
  if (underflow > 0) {
    sortedDots[0].x += underflow;
    for (let index = 1; index < sortedDots.length; index += 1) {
      sortedDots[index].x = Math.max(
        sortedDots[index].x,
        sortedDots[index - 1].x + minGapPx
      );
    }
  }

  sortedDots.forEach(({ dot, x }) => {
    dot.style.left = `${x}px`;
    dot.style.transform = 'translate(-50%, -50%)';
  });

  lineEl.style.height = '24px';
}

function songFingerprint(song) {
  return `${normalizeSongPart(song.title)}|||${normalizeSongPart(song.artist)}`;
}

function normalizeSongPart(value) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function toTitleCase(value) {
  if (!value) return '';
  const lower = value.toLocaleLowerCase();
  return lower.replace(
    /(^|[\s\-\/([{"“‘«])(\p{L})/gu,
    (_match, prefix, letter) => `${prefix}${letter.toLocaleUpperCase()}`
  );
}

function containsCyrillic(value) {
  return /[\u0400-\u052f]/u.test(value);
}

function setScriptFont(element, value) {
  if (!element) return;
  element.classList.toggle('cyrillic-font', containsCyrillic(value || ''));
}

function isSongPlayable(song) {
  return Boolean(song.ytId) && !song.embedBlocked;
}

function preferredStations() {
  const firstPlayableWithDepth = PLAYABLE_STATIONS.filter(
    station => isSongPlayable(station.songs[0]) && countPlayableSongs(station.songs) >= 3
  );

  if (firstPlayableWithDepth.length) return firstPlayableWithDepth;

  const firstPlayable = PLAYABLE_STATIONS.filter(station => isSongPlayable(station.songs[0]));
  if (firstPlayable.length) return firstPlayable;

  return PLAYABLE_STATIONS;
}

function chooseRandomStationFromPool(pool) {
  if (!pool.length) return null;

  let nextStation = pool[Math.floor(Math.random() * pool.length)];
  if (pool.length > 1 && currentStation) {
    while (nextStation.key === currentStation.key) {
      nextStation = pool[Math.floor(Math.random() * pool.length)];
    }
  }

  return nextStation;
}

function chooseRandomStation() {
  const pool = preferredStations();
  const nextStation = chooseRandomStationFromPool(pool);
  if (!nextStation) {
    renderEmptyStation();
    return;
  }

  lastStationKey = nextStation.key;
  setStation(nextStation, { updateHash: true });
}

function chooseRandomStationForCountry(countryCode) {
  const pool = STATIONS.filter(station => station.country === countryCode);
  const nextStation = chooseRandomStationFromPool(pool);
  if (!nextStation) return;
  setStation(nextStation, { updateHash: true });
}

function chooseRandomStationForYear(year) {
  const pool = STATIONS.filter(station => station.year === year);
  const nextStation = chooseRandomStationFromPool(pool);
  if (!nextStation) return;
  setStation(nextStation, { updateHash: true });
}

function setStation(station, options = {}) {
  const { updateHash = true } = options;

  currentSongIndex = -1;
  isPlaying = false;
  document.body.classList.remove('is-playing');

  if (ytPlayer?.stopVideo) {
    ytPlayer.stopVideo();
  }

  currentStation = station;
  lastStationKey = station.key;
  playlist = sortedSongsForStation(station);

  const country = COUNTRY_BY_CODE.get(station.country);
  const countryEl = document.getElementById('station-country');
  countryEl.textContent = country?.name || station.country;
  setScriptFont(countryEl, countryEl.textContent);
  document.getElementById('station-year').textContent = String(station.year);

  renderSongList();
  updateCurrentSongCard(playlist[0] || null);
  renderStationSource(station);
  updateStatus('');
  updatePlayButton();
  updateSortControls();

  if (updateHash) {
    setStationHash(station);
  }
}

function renderEmptyStation() {
  playlist = [];
  currentSongIndex = -1;
  isPlaying = false;
  const countryEl = document.getElementById('station-country');
  countryEl.textContent = 'No station available';
  setScriptFont(countryEl, countryEl.textContent);
  document.getElementById('station-year').textContent = '';
  document.getElementById('songs-list').innerHTML =
    '<li class="empty-state">No playable songs were found.</li>';
  updateCurrentSongCard(null);
  renderStationSource(null);
  updateStatus('No station could be assembled from the current data.');
  updatePlayButton();
}

function syncStationFromHash() {
  rankingMode = rankingModeFromHash();
  const station = stationFromHash();
  if (station) {
    setStation(station, { updateHash: false });
    return;
  }

  chooseRandomStation();
}

function stationFromHash() {
  const hash = decodeURIComponent(window.location.hash.slice(1));
  if (!hash) return null;

  const [countryCode, yearText] = hash.split('/');
  const year = Number.parseInt(yearText, 10);
  if (!countryCode || Number.isNaN(year)) return null;

  return STATION_BY_KEY.get(stationKey(countryCode.toUpperCase(), year)) || null;
}

function setStationHash(station) {
  const modeSuffix = rankingMode === 'chart' ? '/chart' : '';
  const nextHash = `#${encodeURIComponent(station.country)}/${station.year}${modeSuffix}`;
  if (window.location.hash === nextHash) return;
  history.replaceState(null, '', nextHash);
}

function rankingModeFromHash() {
  const hash = decodeURIComponent(window.location.hash.slice(1));
  if (!hash) return 'distinct';

  const parts = hash.split('/');
  return parts[2] === 'chart' ? 'chart' : 'distinct';
}

function songsHavePlayableVideo(songs) {
  return songs.some(isSongPlayable);
}

function countPlayableSongs(songs) {
  return songs.filter(isSongPlayable).length;
}

function renderSongList() {
  const list = document.getElementById('songs-list');
  list.innerHTML = '';

  if (!playlist.length) {
    list.innerHTML = '<li class="empty-state">No songs found for this station.</li>';
    return;
  }

  playlist.forEach((song, index) => {
    const item = document.createElement('li');
    const active = index === currentSongIndex;
    const available = isSongPlayable(song);
    const isUnique = (song.countryCount || 1) === 1;
    const displayTitle = toTitleCase(song.title);
    const displayArtist = toTitleCase(song.artist);

    item.className = 'song-item';
    if (active) item.classList.add('active');
    if (!available) item.classList.add('unavailable');
    if (isUnique) item.classList.add('unique-song');
    item.dataset.index = String(index);

    item.innerHTML =
      `<div class="song-index">${song.chartPosition}</div>` +
      `<div class="song-copy">` +
        `<div class="song-title${containsCyrillic(displayTitle) ? ' cyrillic-font' : ''}">${esc(displayTitle)}</div>` +
        `<div class="song-artist${containsCyrillic(displayArtist) ? ' cyrillic-font' : ''}">${esc(displayArtist)}</div>` +
      `</div>` +
      `<div class="song-status">${songStatusLabel(song, active)}</div>`;

    item.addEventListener('click', () => {
      if (isSongPlayable(song)) {
        playSong(index);
      } else {
        currentSongIndex = -1;
        isPlaying = false;
        document.body.classList.remove('is-playing');
        if (ytPlayer?.stopVideo) ytPlayer.stopVideo();
        renderSongList();
        updateCurrentSongCard(song);
        updatePlayButton();
        updateStatus('This song does not have an embeddable YouTube video yet.');
      }
    });

    list.appendChild(item);
  });
}

function songStatusLabel(song, active) {
  if (song.embedBlocked) {
    return song.embedErrorCode ? `Blocked (${song.embedErrorCode})` : 'Blocked';
  }
  if (!song.ytId) return 'No video';
  if (active && isPlaying) return 'Playing';
  if (active) return 'Selected';
  return distinctionLabel(song);
}

function distinctionLabel(song) {
  const otherCountryCount = Math.max(0, (song.countryCount || 1) - 1);
  if (otherCountryCount === 0) return 'Only here';
  if (otherCountryCount === 1) return '1 other';
  return `${otherCountryCount} others`;
}

function setupControls() {
  document.getElementById('play-toggle').addEventListener('click', () => {
    if (!playlist.length) return;

    if (currentSongIndex === -1) {
      playSong(0);
      return;
    }

    togglePlayback();
  });

  document.getElementById('new-station-btn').addEventListener('click', () => {
    chooseRandomStation();
  });
}

function setupStationHeadingLinks() {
  const countryEl = document.getElementById('station-country');
  const yearEl = document.getElementById('station-year');

  const activateCountry = () => {
    if (!currentStation) return;
    chooseRandomStationForCountry(currentStation.country);
  };

  const activateYear = () => {
    if (!currentStation) return;
    chooseRandomStationForYear(currentStation.year);
  };

  countryEl.addEventListener('click', activateCountry);
  yearEl.addEventListener('click', activateYear);

  [countryEl, yearEl].forEach(element => {
    element.setAttribute('role', 'button');
    element.setAttribute('tabindex', '0');
    element.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (element === countryEl) {
        activateCountry();
      } else {
        activateYear();
      }
    });
  });
}

function setupSortControls() {
  document.getElementById('sort-chart-btn').addEventListener('click', () => {
    setRankingMode('chart');
  });

  document.getElementById('sort-distinct-btn').addEventListener('click', () => {
    setRankingMode('distinct');
  });
}

function setRankingMode(mode) {
  if (rankingMode === mode || !currentStation) return;

  const currentSong = currentSongIndex >= 0 ? playlist[currentSongIndex] : null;
  rankingMode = mode;
  playlist = sortedSongsForStation(currentStation);
  currentSongIndex = currentSong ? playlist.indexOf(currentSong) : -1;
  updateCurrentSongCard(currentSong || playlist[0] || null);
  renderSongList();
  if (currentSongIndex >= 0) {
    scrollActiveSongIntoView();
  }
  updateSortControls();
  setStationHash(currentStation);
}

function sortedSongsForStation(station) {
  const songs = station.songs.slice();

  if (rankingMode === 'distinct') {
    songs.sort((a, b) => {
      const diff = b.distinctionScore - a.distinctionScore;
      if (diff !== 0) return diff;
      return a.originalOrder - b.originalOrder;
    });
    return songs;
  }

  songs.sort((a, b) => a.originalOrder - b.originalOrder);
  return songs;
}

function updateSortControls() {
  const chartBtn = document.getElementById('sort-chart-btn');
  const distinctBtn = document.getElementById('sort-distinct-btn');

  chartBtn.classList.toggle('active', rankingMode === 'chart');
  distinctBtn.classList.toggle('active', rankingMode === 'distinct');
}

function setupKeyboard() {
  document.addEventListener('keydown', event => {
    const target = event.target;
    const isTypingTarget =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (isTypingTarget) return;

    if (event.code === 'Space') {
      event.preventDefault();
      document.getElementById('play-toggle').click();
      return;
    }

    if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      chooseRandomStation();
      return;
    }

    if (!playlist.length) return;

    if (event.key === 'ArrowDown' || event.key.toLowerCase() === 'j') {
      event.preventDefault();
      const nextIndex = findNextPlayableIndex(
        currentSongIndex === -1 ? 0 : currentSongIndex + 1
      );
      if (nextIndex !== -1) playSong(nextIndex);
    }

    if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'k') {
      event.preventDefault();
      const prevIndex = findPreviousPlayableIndex(
        currentSongIndex === -1 ? playlist.length - 1 : currentSongIndex - 1
      );
      if (prevIndex !== -1) playSong(prevIndex);
    }
  });
}

function findNextPlayableIndex(startIndex) {
  for (let i = Math.max(0, startIndex); i < playlist.length; i += 1) {
    if (isSongPlayable(playlist[i])) return i;
  }
  return -1;
}

function findPreviousPlayableIndex(startIndex) {
  for (let i = Math.min(startIndex, playlist.length - 1); i >= 0; i -= 1) {
    if (isSongPlayable(playlist[i])) return i;
  }
  return -1;
}

async function playSong(requestedIndex) {
  const index = findNextPlayableIndex(requestedIndex);
  if (index === -1) {
    isPlaying = false;
    document.body.classList.remove('is-playing');
    updatePlayButton();
    updateStatus('No playable YouTube videos remain in this station.');
    return;
  }

  currentSongIndex = index;
  const song = playlist[index];

  updateCurrentSongCard(song);
  renderSongList();
  scrollActiveSongIntoView();
  updateStatus('');

  try {
    const player = await ensurePlayerReady();
    player.loadVideoById(song.ytId);
    isPlaying = true;
    document.body.classList.add('is-playing');
    updatePlayButton();
  } catch {
    isPlaying = false;
    document.body.classList.remove('is-playing');
    updatePlayButton();
    updateStatus('The YouTube player failed to initialise.');
  }
}

async function togglePlayback() {
  const currentSong = playlist[currentSongIndex];
  if (!currentSong || !isSongPlayable(currentSong)) {
    playSong(0);
    return;
  }

  const player = await ensurePlayerReady();

  if (isPlaying) {
    player.pauseVideo();
    return;
  }

  player.playVideo();
}

function playNextSong() {
  const nextIndex = findNextPlayableIndex(currentSongIndex + 1);
  if (nextIndex === -1) {
    isPlaying = false;
    document.body.classList.remove('is-playing');
    updatePlayButton();
    updateStatus('Station finished. Pick a new station to keep listening.');
    return;
  }

  playSong(nextIndex);
}

function updateCurrentSongCard(song) {
  const titleEl = document.getElementById('current-song-title');
  const metaEl = document.getElementById('current-song-meta');
  const linkEl = document.getElementById('current-song-link');
  const rankStripEl = document.getElementById('current-song-rank-strip');

  if (!song) {
    titleEl.textContent = 'No track available';
    metaEl.textContent = '';
    setScriptFont(titleEl, titleEl.textContent);
    setScriptFont(metaEl, metaEl.textContent);
    linkEl.href = 'https://www.youtube.com/';
    linkEl.textContent = 'Open on YouTube ↗';
    rankStripEl.innerHTML = '<div class="rank-strip-empty">No chart spread</div>';
    return;
  }

  const displayTitle = toTitleCase(song.title);
  const displayArtist = toTitleCase(song.artist);
  titleEl.textContent = displayTitle;
  metaEl.textContent = displayArtist;
  setScriptFont(titleEl, displayTitle);
  setScriptFont(metaEl, displayArtist);

  if (song.ytId) {
    linkEl.href = `https://www.youtube.com/watch?v=${song.ytId}`;
    linkEl.textContent = 'Open on YouTube ↗';
  } else {
    linkEl.href = youtubeSearchUrl(song);
    linkEl.textContent = 'Search on YouTube ↗';
  }

  const distribution = rankDistributionForSong(song);
  if (!distribution.length) {
    rankStripEl.innerHTML = '<div class="rank-strip-empty">No chart spread</div>';
    return;
  }

  rankStripEl.innerHTML =
    '<div class="rank-strip-line">' +
      '<div class="rank-strip-axis" aria-hidden="true"></div>' +
      distribution.map(dot => (
        `<a ` +
          `class="rank-strip-dot${dot.isFocal ? ' rank-strip-dot-focal' : ''}" ` +
          `style="left: ${dot.positionPercent}%;" ` +
          `href="${stationHashFor(dot.countryCode, song.year)}" ` +
          `data-country="${esc(dot.countryCode)}" ` +
          `data-year="${song.year}" ` +
          `data-position-percent="${dot.positionPercent}" ` +
          `data-tooltip="${esc(dot.tooltip)}" ` +
          `aria-label="${esc(`${dot.countryName}, rank ${dot.scaleRank}`)}"` +
        '></a>'
      )).join('') +
    '</div>' +
    '<div class="rank-strip-scale"><span>1</span><span>100</span></div>';

  layoutRankStripDots();
}

function renderStationSource(station) {
  const sourceEl = document.getElementById('station-source');
  if (!sourceEl) return;

  const source = stationSourceFor(station);
  if (!source) {
    sourceEl.textContent = '';
    return;
  }

  sourceEl.innerHTML =
    `Source: <a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a>`;
}

function updateStatus(message) {
  document.getElementById('station-status').textContent = message;
}

function updatePlayButton() {
  document.getElementById('play-toggle').textContent = isPlaying ? 'Pause' : 'Play';
}

function scrollActiveSongIntoView() {
  const activeRow = document.querySelector('.song-item.active');
  if (activeRow) {
    activeRow.scrollIntoView({ block: 'nearest' });
  }
}

function youtubeSearchUrl(song) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${song.artist} ${song.title}`
  )}`;
}

function esc(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureYouTubeApi() {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }

  if (ytApiReadyPromise) {
    return ytApiReadyPromise;
  }

  ytApiReadyPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = reject;

    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') previousReady();
      resolve(window.YT);
    };

    document.head.appendChild(script);
  });

  return ytApiReadyPromise;
}

function bootstrapYouTubePlayer() {
  ensureYouTubeApi()
    .then(() => {
      ytPlayer = new YT.Player('youtube-player', {
        width: '1',
        height: '1',
        host: 'https://www.youtube-nocookie.com',
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: () => playerReadyResolve(ytPlayer),
          onStateChange: handlePlayerStateChange,
          onError: handlePlayerError,
        },
      });
    })
    .catch(() => {
      if (playerReadyReject) {
        playerReadyReject(new Error('YouTube player failed to load.'));
      }
      updateStatus('The YouTube player script could not be loaded.');
    });
}

function ensurePlayerReady() {
  return playerReadyPromise;
}

function handlePlayerStateChange(event) {
  if (!playlist.length) return;
  if (currentSongIndex === -1) return;

  if (event.data === YT.PlayerState.PLAYING) {
    isPlaying = true;
    document.body.classList.add('is-playing');
    updateCurrentSongCard(playlist[currentSongIndex]);
    updatePlayButton();
    updateStatus('');
    return;
  }

  if (event.data === YT.PlayerState.PAUSED) {
    isPlaying = false;
    document.body.classList.remove('is-playing');
    updateCurrentSongCard(playlist[currentSongIndex]);
    updatePlayButton();
    updateStatus('');
    return;
  }

  if (event.data === YT.PlayerState.ENDED && currentSongIndex !== -1) {
    isPlaying = false;
    document.body.classList.remove('is-playing');
    updatePlayButton();
    playNextSong();
  }
}

function handlePlayerError(event) {
  if (currentSongIndex === -1) return;

  const song = playlist[currentSongIndex];
  if (song) {
    song.embedBlocked = true;
    song.embedErrorCode = event?.data ?? null;
  }

  renderSongList();
  updateStatus(
    song?.embedErrorCode
      ? `Skipped a YouTube video with player error ${song.embedErrorCode}.`
      : 'Skipped a YouTube video that cannot be embedded.'
  );
  playNextSong();
}
