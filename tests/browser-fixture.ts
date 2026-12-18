export const url = "http://127.0.0.1:" + (process.env.FACTORY_BROWSER_TEST_PORT ?? "4330");
export const owner = "browser-owner-fixture-key-local";
export const viewer = "browser-viewer-fixture-key-local";
export const publisher = "browser-publisher-fixture-key-local";
export const deliveryScopes = { chromium: "delivery-desktop", firefox: "delivery-phone" };
export const fixtureThread = "0f000000-0000-4000-8000-000000000001";
export const deliveryCredential = (scope: string) => "browser-device-fixture-key-" + scope;
