/**
 * The privacy page is a store-listing URL (App Store privacyPolicyUrl, Google Play's policy link),
 * so its WORDS are the contract. This suite renders the page to static HTML and reads the text a
 * visitor sees.
 *
 * Why not `import PrivacyPage from './page'`: this `api` project compiles with tsconfig.json, whose
 * `"jsx": "preserve"` (what Next wants) emits raw JSX that node cannot run. So the test transpiles
 * the page itself with `jsx: react-jsx` and renders the result — the same tree `next build`
 * prerenders (`dynamic = 'force-static'`), minus the layout.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function renderedText(): string {
  const source = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2019,
      esModuleInterop: true,
    },
  });
  const mod: { exports: { default?: ComponentType } } = { exports: {} };
  // Evaluating the transpiled page is the point: it runs the page module as `next build` would.
  new Function('require', 'module', 'exports', outputText)(require, mod, mod.exports);
  const Page = mod.exports.default;
  if (!Page) throw new Error('privacy page has no default export');
  return renderToStaticMarkup(createElement(Page))
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const text = renderedText();

describe('privacy page text', () => {
  test('covers the app on iPhone and on Android, not the iOS app alone', () => {
    expect(text).toContain('It applies to the Kinda Healthy app on iPhone and on Android, and to the service behind it.');
    expect(text).not.toContain('It applies to the iOS app and the service behind it.');
    expect(text).toContain('neither the iPhone app nor the Android app contains one');
    expect(text).not.toContain('the iOS app contains none');
  });

  test('says the Android app reads no health data', () => {
    expect(text).toContain('Apple Health is on iPhone only. The Android app reads no health data from your phone');
  });

  test('names Sign in with Apple and Google and what they send', () => {
    expect(text).toContain('If you sign in with Apple or Google.');
    expect(text).toContain('Apple or Google gives us your email address, your name, and an ID for your account with them');
    expect(text).toContain('The app shows that name on your Profile.');
    // Google on Android is planned after launch: no sentence may tie a sign-in option to a platform.
    expect(text).toContain('Not every way to sign in is offered on every device.');
    expect(text).not.toContain('the app offers email and password only');
  });

  test('lists weigh-ins, saved meals and the streak among what the app collects', () => {
    expect(text).toContain('Weigh-ins, saved meals and your streak.');
  });

  test('lists Apple and Google among those who process data', () => {
    expect(text).toContain('Apple and Google confirm who you are if you choose Sign in with Apple or Sign in with Google');
  });

  test('deletion covers what Apple or Google sent', () => {
    expect(text).toContain('the email address, name and ID we received from them are deleted too');
    // The web deletion page offers email + password and Google, not Apple.
    expect(text).toContain('If that page does not offer the way you sign in, use the app instead.');
  });

  test('says data travels encrypted', () => {
    expect(text).toContain('travels over an encrypted (HTTPS) connection');
  });

  test('failed entries are kept linked to the account, not "the same way"', () => {
    expect(text).not.toContain('Entries that fail to parse are recorded the same way.');
    expect(text).toContain('Entries that fail to parse are also kept, in a separate log linked to your account');
  });

  test('keeps the sentences the doc-check claims read off the served page', () => {
    // claims privacy-policy-url-serves-the-policy and privacy-adopted-health-figure-carve-out-is-served
    expect(text).toContain('Active Energy Burned');
    expect(text).toContain('saved as your own entry');
    expect(text).toContain('revoking access does not remove it');
  });
});
