/**
 * Scope lock settings and the mail password.
 * Settings live in config/scope-lock.json. The SMTP password lives in
 * data/scope-lock-mail.json and is not returned to the browser.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { normalize } = require('./scope-lock');

function createScopeLockStore(options) {
  const file = options.file;
  const secretFile = options.secretFile;

  function load() {
    try {
      return normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      return normalize(null);
    }
  }

  function save(config) {
    const next = normalize(config);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    return next;
  }

  function loadPass() {
    try {
      const parsed = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
      return String(parsed && parsed.pass || '');
    } catch (err) {
      return '';
    }
  }

  function savePass(pass) {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, JSON.stringify({ pass: String(pass || '') }, null, 2) + '\n');
  }

  return { load, save, loadPass, savePass };
}

module.exports = { createScopeLockStore };
