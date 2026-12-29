#!/usr/bin/env node
// Idempotent configurator for Radarr v5, Sonarr v4 and Jellyfin language rules.
// Safe by default (--dry-run); pass --apply to write changes.
// Never logs or prints API keys. Zero external dependencies (Node.js 20+ fetch).

const REGEX_CASTELLANO =
  '\\b(castellano|espa[ñn]a|spain|es[-._ ]?es|spa[-._ ]?es|european[-._ ]?spanish)\\b';
const REGEX_LATINO =
  '\\b(latino|lat|es[-._ ]?la|es[-._ ]?mx|es[-._ ]?419|spa[-._ ]?lat|spanish[-._ ]?lat(in[oa]?)?)\\b';
const REGEX_ENGLISH_OR_DUAL =
  '\\b(dual|multi|eng|english|ing|ingl[eé]s|orig(inal)?|en[-._ ]?es|es[-._ ]?en)\\b';
const REGEX_SUB_LATINO =
  '\\b(sub(s|titulado|titulada)?[-._ ]?lat(ino)?|lat(ino)?[-._ ]?sub(s)?)\\b';
const REGEX_MULTI_AUDIO = '\\b(multi([-._ ]?audio)?|dual([-._ ]?audio)?)\\b';

const CUSTOM_FORMATS = [
  {
    name: 'Solo Castellano / Espana',
    includeCustomFormatWhenRenaming: false,
    specifications: [
      {
        name: 'Castellano / Espana',
        implementation: 'ReleaseTitleSpecification',
        negate: false,
        required: true,
        fields: [{ name: 'value', value: REGEX_CASTELLANO }],
      },
      {
        name: 'No incluye Latino',
        implementation: 'ReleaseTitleSpecification',
        negate: true,
        required: true,
        fields: [{ name: 'value', value: REGEX_LATINO }],
      },
    ],
  },
  {
    name: 'Dual Latino + Ingles',
    includeCustomFormatWhenRenaming: false,
    specifications: [
      {
        name: 'Incluye Latino',
        implementation: 'ReleaseTitleSpecification',
        negate: false,
        required: true,
        fields: [{ name: 'value', value: REGEX_LATINO }],
      },
      {
        name: 'Incluye Ingles o Dual/Multi',
        implementation: 'ReleaseTitleSpecification',
        negate: false,
        required: true,
        fields: [{ name: 'value', value: REGEX_ENGLISH_OR_DUAL }],
      },
      {
        name: 'No es solo subtitulado latino',
        implementation: 'ReleaseTitleSpecification',
        negate: true,
        required: true,
        fields: [{ name: 'value', value: REGEX_SUB_LATINO }],
      },
    ],
  },
  {
    name: 'Audio Latino',
    includeCustomFormatWhenRenaming: false,
    specifications: [
      {
        name: 'Incluye Latino',
        implementation: 'ReleaseTitleSpecification',
        negate: false,
        required: true,
        fields: [{ name: 'value', value: REGEX_LATINO }],
      },
      {
        name: 'No es solo subtitulado latino',
        implementation: 'ReleaseTitleSpecification',
        negate: true,
        required: true,
        fields: [{ name: 'value', value: REGEX_SUB_LATINO }],
      },
    ],
  },
  {
    name: 'Multi Audio',
    includeCustomFormatWhenRenaming: false,
    specifications: [
      {
        name: 'Multi / Dual Audio',
        implementation: 'ReleaseTitleSpecification',
        negate: false,
        required: true,
        fields: [{ name: 'value', value: REGEX_MULTI_AUDIO }],
      },
    ],
  },
];

const DUAL_SCORES = {
  'Dual Latino + Ingles': 2000,
  'Audio Latino': 1000,
  'Multi Audio': 500,
  'Solo Castellano / Espana': -10000,
};

const LATINO_ONLY_SCORES = {
  'Audio Latino': 2000,
  'Dual Latino + Ingles': 500,
  'Multi Audio': 0,
  'Solo Castellano / Espana': -10000,
};

const RADARR_PROFILES = [
  {
    name: 'Peliculas - Dual (Latino + Ingles)',
    upgradeAllowed: true,
    minFormatScore: 0,
    cutoffFormatScore: 3000,
    minUpgradeFormatScore: 1,
    scores: DUAL_SCORES,
  },
  {
    name: 'Peliculas Animadas - Espanol Latino',
    upgradeAllowed: true,
    minFormatScore: 2000,
    cutoffFormatScore: 2000,
    minUpgradeFormatScore: 1,
    scores: LATINO_ONLY_SCORES,
  },
];

const SONARR_PROFILES = [
  {
    name: 'Series - Dual (Latino + Ingles)',
    upgradeAllowed: true,
    minFormatScore: 0,
    cutoffFormatScore: 3000,
    minUpgradeFormatScore: 1,
    scores: DUAL_SCORES,
  },
  {
    name: 'Dibujos Animados - Espanol Latino',
    upgradeAllowed: true,
    minFormatScore: 2000,
    cutoffFormatScore: 2000,
    minUpgradeFormatScore: 1,
    scores: LATINO_ONLY_SCORES,
  },
];

const JELLYFIN_USER_PREFS = {
  AudioLanguagePreference: 'spa',
  PlayDefaultAudioTrack: false,
  SubtitleLanguagePreference: 'spa',
  SubtitleMode: 'OnlyForced',
};

function printHelp() {
  console.log(`Usage: node scripts/configure-media-languages.mjs [options]

Configures Radarr v5, Sonarr v4 and Jellyfin language rules idempotently.
Dry-run is the default mode (no writes performed).

Options:
  --apply                 Apply changes (default is --dry-run)
  --dry-run               Preview changes without writing
  --base-profile <name>   Template quality profile to clone (default: HD-1080p)
  --only <list>           Comma-separated services: radarr,sonarr,jellyfin
  --help, -h              Show this help

Environment variables:
  RADARR_BASE_URL         Default: http://127.0.0.1:7878
  RADARR_API_KEY          Radarr API key (required to configure Radarr)
  SONARR_BASE_URL         Default: http://127.0.0.1:8989
  SONARR_API_KEY          Sonarr API key (required to configure Sonarr)
  JELLYFIN_BASE_URL       Default: http://127.0.0.1:8096
  JELLYFIN_API_KEY        Jellyfin API key (required to configure Jellyfin)`);
}

function parseArgs(argv) {
  const opts = {
    apply: false,
    baseProfile: 'HD-1080p',
    only: new Set(['radarr', 'sonarr', 'jellyfin']),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--apply') {
      opts.apply = true;
    } else if (arg === '--dry-run') {
      opts.apply = false;
    } else if (arg === '--base-profile') {
      const value = argv[++i];
      if (!value) throw new Error('--base-profile requires a value');
      opts.baseProfile = value;
    } else if (arg.startsWith('--base-profile=')) {
      opts.baseProfile = arg.slice('--base-profile='.length);
    } else if (arg === '--only') {
      const value = argv[++i];
      if (!value) throw new Error('--only requires a value');
      opts.only = new Set(value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    } else if (arg.startsWith('--only=')) {
      opts.only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

async function httpJson(url, headers, init = {}) {
  const res = await fetch(url, {
    ...init,
    redirect: 'error',
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    const snippet = text.slice(0, 400).replace(/\s+/g, ' ');
    throw new Error(`HTTP ${res.status} on ${init.method || 'GET'} ${new URL(url).pathname}: ${snippet}`);
  }
  if (!text.trim()) return null;
  return JSON.parse(text);
}

function normalizeSpecFields(fields) {
  const out = {};
  for (const field of fields ?? []) {
    if (field && typeof field.name === 'string' && field.name === 'value') {
      out[field.name] = field.value;
    }
  }
  return out;
}

function customFormatMatches(existing, desired) {
  if (Boolean(existing.includeCustomFormatWhenRenaming) !== Boolean(desired.includeCustomFormatWhenRenaming)) {
    return false;
  }
  const exSpecs = existing.specifications ?? [];
  const deSpecs = desired.specifications ?? [];
  if (exSpecs.length !== deSpecs.length) return false;
  for (let i = 0; i < deSpecs.length; i++) {
    const ex = exSpecs.find((s) => s.name === deSpecs[i].name);
    if (!ex) return false;
    if (ex.implementation !== deSpecs[i].implementation) return false;
    if (Boolean(ex.negate) !== Boolean(deSpecs[i].negate)) return false;
    if (Boolean(ex.required) !== Boolean(deSpecs[i].required)) return false;
    const exVal = normalizeSpecFields(ex.fields).value;
    const deVal = normalizeSpecFields(deSpecs[i].fields).value;
    if (exVal !== deVal) return false;
  }
  return true;
}

function pickTemplateProfile(profiles, preferredName) {
  const byName = (name) =>
    profiles.find((p) => typeof p.name === 'string' && p.name.trim().toLowerCase() === name.toLowerCase());
  return byName(preferredName) || byName('Any') || profiles[0];
}

function buildFormatItems(allCustomFormats, scoresByName) {
  return allCustomFormats.map((cf) => ({
    format: cf.id,
    name: cf.name,
    score: Object.hasOwn(scoresByName, cf.name) ? scoresByName[cf.name] : 0,
  }));
}

function formatItemsEqual(existingItems, desiredItems) {
  const exMap = new Map((existingItems ?? []).map((item) => [item.format, item.score]));
  if (exMap.size !== desiredItems.length) return false;
  for (const item of desiredItems) {
    if (exMap.get(item.format) !== item.score) return false;
  }
  return true;
}

async function configureArr(serviceLabel, baseUrl, apiKey, profileSpecs, opts) {
  console.log(`\n=== ${serviceLabel} (${baseUrl}) ===`);
  const base = baseUrl.replace(/\/+$/, '');
  const headers = { 'X-Api-Key': apiKey };

  // 1) Read indexers (read-only diagnostic)
  const indexers = await httpJson(`${base}/api/v3/indexer`, headers);
  if (!indexers || indexers.length === 0) {
    console.log('  [WARN] No indexers configured.');
  } else {
    console.log(`  Indexers (${indexers.length}):`);
    for (const idx of indexers) {
      const enabled = idx.enableRss || idx.enableAutomaticSearch || idx.enableInteractiveSearch;
      console.log(`    - ${idx.name} (implementation=${idx.implementation}, active=${Boolean(enabled)})`);
    }
  }

  // 2) Upsert Custom Formats
  const existingCfs = (await httpJson(`${base}/api/v3/customformat`, headers)) ?? [];
  const cfByName = new Map(existingCfs.map((cf) => [cf.name.toLowerCase(), cf]));
  let simulatedId = -100;

  for (const desired of CUSTOM_FORMATS) {
    const current = cfByName.get(desired.name.toLowerCase());
    if (!current) {
      console.log(`  [CF] CREATE "${desired.name}"`);
      if (opts.apply) {
        const created = await httpJson(`${base}/api/v3/customformat`, headers, {
          method: 'POST',
          body: JSON.stringify(desired),
        });
        cfByName.set(desired.name.toLowerCase(), created);
      } else {
        cfByName.set(desired.name.toLowerCase(), { id: simulatedId--, name: desired.name });
      }
    } else if (!customFormatMatches(current, desired)) {
      console.log(`  [CF] UPDATE "${desired.name}" (id=${current.id})`);
      if (opts.apply) {
        const updated = await httpJson(`${base}/api/v3/customformat/${current.id}`, headers, {
          method: 'PUT',
          body: JSON.stringify({ ...current, ...desired, id: current.id }),
        });
        cfByName.set(desired.name.toLowerCase(), updated);
      }
    } else {
      console.log(`  [CF] OK "${desired.name}" (id=${current.id})`);
    }
  }

  const allCfs = opts.apply
    ? (await httpJson(`${base}/api/v3/customformat`, headers)) ?? []
    : [...cfByName.values()];

  // 3) Read existing quality profiles and optional language catalog (Radarr v5)
  const existingProfiles = (await httpJson(`${base}/api/v3/qualityprofile`, headers)) ?? [];
  if (existingProfiles.length === 0) {
    throw new Error(`${serviceLabel} has no quality profiles to use as a template.`);
  }
  const template = pickTemplateProfile(existingProfiles, opts.baseProfile);
  console.log(`  Template profile: "${template.name}" (id=${template.id})`);

  let anyLanguage = null;
  if (Object.hasOwn(template, 'language')) {
    const languages = (await httpJson(`${base}/api/v3/language`, headers)) ?? [];
    anyLanguage =
      languages.find((l) => l.name === 'Any') ||
      languages.find((l) => l.id === -1) ||
      { id: -1, name: 'Any' };
  }

  // 4) Upsert Quality Profiles
  for (const spec of profileSpecs) {
    const formatItems = buildFormatItems(allCfs, spec.scores);
    const current = existingProfiles.find((p) => p.name.toLowerCase() === spec.name.toLowerCase());

    if (!current) {
      const payload = structuredClone(template);
      delete payload.id;
      payload.name = spec.name;
      payload.upgradeAllowed = spec.upgradeAllowed;
      payload.minFormatScore = spec.minFormatScore;
      payload.cutoffFormatScore = spec.cutoffFormatScore;
      payload.minUpgradeFormatScore = spec.minUpgradeFormatScore;
      payload.formatItems = formatItems;
      if (anyLanguage) payload.language = anyLanguage;

      console.log(
        `  [Profile] CREATE "${spec.name}" (min=${spec.minFormatScore}, cutoff=${spec.cutoffFormatScore}, upgrade=${spec.upgradeAllowed})`,
      );
      if (opts.apply) {
        const created = await httpJson(`${base}/api/v3/qualityprofile`, headers, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        console.log(`    -> created id=${created.id}`);
      }
    } else {
      const langMatches = !anyLanguage || current.language?.id === anyLanguage.id;
      const matches =
        Boolean(current.upgradeAllowed) === Boolean(spec.upgradeAllowed) &&
        Number(current.minFormatScore) === spec.minFormatScore &&
        Number(current.cutoffFormatScore) === spec.cutoffFormatScore &&
        Number(current.minUpgradeFormatScore) === spec.minUpgradeFormatScore &&
        langMatches &&
        formatItemsEqual(current.formatItems, formatItems);

      if (matches) {
        console.log(`  [Profile] OK "${spec.name}" (id=${current.id})`);
      } else {
        const payload = {
          ...current,
          upgradeAllowed: spec.upgradeAllowed,
          minFormatScore: spec.minFormatScore,
          cutoffFormatScore: spec.cutoffFormatScore,
          minUpgradeFormatScore: spec.minUpgradeFormatScore,
          formatItems,
          ...(anyLanguage ? { language: anyLanguage } : {}),
        };
        console.log(
          `  [Profile] UPDATE "${spec.name}" (id=${current.id}, min=${spec.minFormatScore}, cutoff=${spec.cutoffFormatScore})`,
        );
        if (opts.apply) {
          await httpJson(`${base}/api/v3/qualityprofile/${current.id}`, headers, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
        }
      }
    }
  }
}

async function configureJellyfin(baseUrl, apiKey, opts) {
  console.log(`\n=== Jellyfin (${baseUrl}) ===`);
  const base = baseUrl.replace(/\/+$/, '');
  const headers = { Authorization: `MediaBrowser Token="${apiKey}"` };

  // 1) Update user playback preferences
  const users = (await httpJson(`${base}/Users`, headers)) ?? [];
  if (users.length === 0) {
    console.log('  [WARN] No Jellyfin users found.');
  }
  for (const user of users) {
    const cfg = user.Configuration ?? {};
    const diffs = [];
    for (const [key, desired] of Object.entries(JELLYFIN_USER_PREFS)) {
      if (cfg[key] !== desired) {
        diffs.push(`${key}: ${JSON.stringify(cfg[key])} -> ${JSON.stringify(desired)}`);
      }
    }
    if (diffs.length === 0) {
      console.log(`  [User] OK "${user.Name}"`);
    } else {
      console.log(`  [User] UPDATE "${user.Name}": ${diffs.join(', ')}`);
      if (opts.apply) {
        await httpJson(`${base}/Users/${encodeURIComponent(user.Id)}/Configuration`, headers, {
          method: 'POST',
          body: JSON.stringify({ ...cfg, ...JELLYFIN_USER_PREFS }),
        });
      }
    }
  }

  // 2) Inspect virtual folders (report metadata language/country)
  const folders = (await httpJson(`${base}/Library/VirtualFolders`, headers)) ?? [];
  console.log(`  Libraries (${folders.length}):`);
  for (const folder of folders) {
    const lo = folder.LibraryOptions ?? {};
    console.log(
      `    - ${folder.Name} (type=${folder.CollectionType ?? 'unknown'}, metadataLang=${lo.PreferredMetadataLanguage || '(unset)'}, country=${lo.MetadataCountryCode || '(unset)'})`,
    );
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`Mode: ${opts.apply ? 'APPLY' : 'DRY-RUN (no writes)'}`);

  let ranAny = false;

  if (opts.only.has('radarr')) {
    const apiKey = process.env.RADARR_API_KEY?.trim();
    const baseUrl = process.env.RADARR_BASE_URL?.trim() || 'http://127.0.0.1:7878';
    if (!apiKey) {
      console.log('\n=== Radarr: skipped (RADARR_API_KEY not set) ===');
    } else {
      await configureArr('Radarr', baseUrl, apiKey, RADARR_PROFILES, opts);
      ranAny = true;
    }
  }

  if (opts.only.has('sonarr')) {
    const apiKey = process.env.SONARR_API_KEY?.trim();
    const baseUrl = process.env.SONARR_BASE_URL?.trim() || 'http://127.0.0.1:8989';
    if (!apiKey) {
      console.log('\n=== Sonarr: skipped (SONARR_API_KEY not set) ===');
    } else {
      await configureArr('Sonarr', baseUrl, apiKey, SONARR_PROFILES, opts);
      ranAny = true;
    }
  }

  if (opts.only.has('jellyfin')) {
    const apiKey = process.env.JELLYFIN_API_KEY?.trim();
    const baseUrl = process.env.JELLYFIN_BASE_URL?.trim() || 'http://127.0.0.1:8096';
    if (!apiKey) {
      console.log('\n=== Jellyfin: skipped (JELLYFIN_API_KEY not set) ===');
    } else {
      await configureJellyfin(baseUrl, apiKey, opts);
      ranAny = true;
    }
  }

  if (!ranAny) {
    console.log('\nNo services configured (set RADARR_API_KEY, SONARR_API_KEY and/or JELLYFIN_API_KEY).');
    process.exit(1);
  }

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
