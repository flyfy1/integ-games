import { expect, test, type TestInfo } from '@playwright/test';
import arena from './adapters-c/arena';
import ashfall from './adapters-c/ashfall';
import { twoDevices, type Devices } from './adapters-c/kit';
import lanternWorks from './adapters-c/lantern-works';
import midnightKitchen from './adapters-c/midnight-kitchen';
import pelicanBike from './adapters-c/pelican-bike';

/**
 * One check per game with a progress adapter (docs/PROGRESS_ADAPTERS.md): device A has progress, device B
 * (another browser context, the same account) opens the game and visibly continues from there. The server is
 * the in-memory one (src/core/progress-mock.ts). Each game's steps are in tests/e2e/adapters-c/<slug>.ts.
 */
const GAMES: [string, (devices: Devices, testInfo: TestInfo) => Promise<void>][] = [
  ['Lantern Works', lanternWorks], ['Pelican Bike', pelicanBike], ['Ashfall', ashfall], ['Midnight Kitchen', midnightKitchen], ['Pocket Survivor', arena]
];

for (const [name, check] of GAMES) {
  test(`${name}: a second device of the same account continues where the first one stopped`, async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const devices = await twoDevices(browser, baseURL, testInfo);
    await check(devices, testInfo);
    expect(devices.errors).toEqual([]);
    await devices.close();
  });
}
