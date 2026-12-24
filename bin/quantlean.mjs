#!/usr/bin/env node
import { main } from '../lib/cli/main.mjs';

process.exitCode = await main();
