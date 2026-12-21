import { inject } from 'vitest';
import { toEnv } from './postgres.global-setup.js';

// Runs in each test worker before the test file is imported, so AppConfigModule
// (validated at import time) sees the disposable database.
Object.assign(process.env, toEnv(inject('database')));
