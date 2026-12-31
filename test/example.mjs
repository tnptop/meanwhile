import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewImport } from '../dist/import.js';
import { reporting, unassigned } from './fixtures.mjs';

// Always create an isolated workspace, even if MEANWHILE_HOME is already set.
const directory = mkdtempSync(join(tmpdir(), 'meanwhile-example-'));
const { projectId } = previewImport(directory, reporting).confirm();
previewImport(directory, unassigned(projectId)).confirm();
console.log(directory);
