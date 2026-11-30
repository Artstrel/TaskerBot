/**
 * Contract & Regression Test Suite for Telegram OAuth Flow
 *
 * Verifies fixes for:
 * 1. AuthCallback hang caused by inline onCancel prop / StrictMode resetting closure isMounted while hasExecutedRef blocks re-entry.
 * 2. Desktop popup removal in favor of unified full-page redirect and no PKCE overwrite after login initiation.
 * 3. State-keyed PKCE storage helpers (no preload side-effect mutation of localStorage/sessionStorage).
 * 4. window.fetch interceptor never silently re-executing failed/aborted /api requests (protecting single-use OAuth codes).
 * 5. Explicit CORS allowlist in main.py (no allow_origins=["*"] combined with allow_credentials=True).
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Telegram OAuth Frontend & Backend Contracts', () => {
  test('App.jsx memoizes handleAuthCancel instead of passing an inline function to AuthCallback', () => {
    const appSrc = readRepoFile('frontend/src/App.jsx');
    assert.match(
      appSrc,
      /const handleAuthCancel = useCallback\(/,
      'App.jsx must memoize handleAuthCancel via useCallback'
    );
    assert.match(
      appSrc,
      /<AuthCallback[\s\S]*?onCancel=\{handleAuthCancel\}/,
      'App.jsx must pass memoized handleAuthCancel to AuthCallback'
    );
    assert.doesNotMatch(
      appSrc,
      /<AuthCallback[\s\S]*?onCancel=\{\(\) =>/,
      'App.jsx must not pass an inline arrow function as onCancel to AuthCallback'
    );
  });

  test('AuthCallback.jsx uses mountedRef + callback refs so re-renders or StrictMode cannot orphan performExchange', () => {
    const cbSrc = readRepoFile('frontend/src/components/AuthCallback.jsx');
    assert.match(cbSrc, /const mountedRef = useRef\(true\)/, 'AuthCallback must track mount state via mountedRef');
    assert.match(cbSrc, /onLoginSuccessRef\.current = onLoginSuccess/, 'AuthCallback must keep latest onLoginSuccess in a ref');
    assert.match(cbSrc, /onCancelRef\.current = onCancel/, 'AuthCallback must keep latest onCancel in a ref');
    assert.match(cbSrc, /getPkceVerifier\(state\)/, 'AuthCallback must resolve PKCE verifier by state');
    assert.doesNotMatch(
      cbSrc,
      /\},\s*\[onLoginSuccess,\s*onCancel\]\)/,
      'AuthCallback exchange effect must not depend on [onLoginSuccess, onCancel]'
    );
  });

  test('LoginScreen.jsx uses unified full-page redirect and does not open desktop popup or clobber PKCE after click', () => {
    const loginSrc = readRepoFile('frontend/src/components/LoginScreen.jsx');
    assert.match(loginSrc, /savePkceState\(data\.state,\s*data\.code_verifier\)/, 'LoginScreen must persist PKCE via savePkceState right before redirect');
    assert.match(loginSrc, /window\.location\.href = data\.auth_url/, 'LoginScreen must perform full-page redirect to Telegram OAuth URL');
    assert.doesNotMatch(
      loginSrc,
      /window\.open\(\s*data\.auth_url/,
      'LoginScreen must not open a desktop popup for Telegram OAuth'
    );
  });

  test('api.js keeps preload URL builders pure, isolates PKCE by state, enforces exchange timeout, and never double-fetches on error', () => {
    const apiSrc = readRepoFile('frontend/src/api.js');

    // Extract buildClientTelegramAuthUrl body and ensure it does not write storage
    const buildFnMatch = apiSrc.match(
      /export const buildClientTelegramAuthUrl = async[\s\S]*?\n\};/
    );
    assert.ok(buildFnMatch, 'buildClientTelegramAuthUrl must exist in api.js');
    assert.doesNotMatch(
      buildFnMatch[0],
      /localStorage\.setItem|sessionStorage\.setItem/,
      'buildClientTelegramAuthUrl must not mutate localStorage/sessionStorage during preload'
    );

    // Extract getTelegramAuthUrl body and ensure it does not write storage
    const getUrlFnMatch = apiSrc.match(
      /export const getTelegramAuthUrl = async[\s\S]*?\n\};/
    );
    assert.ok(getUrlFnMatch, 'getTelegramAuthUrl must exist in api.js');
    assert.doesNotMatch(
      getUrlFnMatch[0],
      /localStorage\.setItem|sessionStorage\.setItem/,
      'getTelegramAuthUrl must not mutate localStorage/sessionStorage during preload'
    );

    // Verify PKCE state helpers exist
    assert.match(apiSrc, /export const savePkceState =/, 'api.js must export savePkceState');
    assert.match(apiSrc, /export const getPkceVerifier =/, 'api.js must export getPkceVerifier');
    assert.match(apiSrc, /export const clearPkceState =/, 'api.js must export clearPkceState');

    // Verify exchangeTelegramAuthCode uses AbortController timeout
    const exchangeFnMatch = apiSrc.match(
      /export const exchangeTelegramAuthCode = async[\s\S]*?\n\};/
    );
    assert.ok(exchangeFnMatch, 'exchangeTelegramAuthCode must exist in api.js');
    assert.match(
      exchangeFnMatch[0],
      /new AbortController\(\)/,
      'exchangeTelegramAuthCode must enforce a per-attempt AbortController timeout'
    );

    // Verify window.fetch wrapper does not fall through from _origFetch error to a second _origFetch
    const fetchWrapperMatch = apiSrc.match(
      /if \(typeof window !== 'undefined' && window\.fetch\) \{[\s\S]*?\n\}/
    );
    assert.ok(fetchWrapperMatch, 'window.fetch wrapper must exist in api.js');
    assert.doesNotMatch(
      fetchWrapperMatch[0],
      /const res = await _origFetch[\s\S]*?catch \(_\) \{\}[\s\S]*?return _origFetch/,
      'window.fetch wrapper must not catch _origFetch failures and retry a second time'
    );
  });

  test('main.py uses explicit CORS allowlist instead of wildcard with allow_credentials=True', () => {
    const mainSrc = readRepoFile('main.py');
    assert.doesNotMatch(
      mainSrc,
      /allow_origins=\["\*"\]/,
      'main.py must not configure allow_origins=["*"] with allow_credentials=True'
    );
    assert.match(mainSrc, /def _build_cors_origins\(\)/, 'main.py must build explicit CORS origins');
    assert.match(mainSrc, /https:\/\/artstrel\.github\.io/, 'main.py must allow GitHub Pages origin');
    assert.match(mainSrc, /allow_origin_regex=/, 'main.py must define allow_origin_regex for github.io / onrender.com');
  });
});
