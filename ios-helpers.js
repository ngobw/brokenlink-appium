// ios-helpers.js

export async function waitForPossibleSafari(driver, timeoutMs = 8000) {
  await driver.pause(500);

  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const info = await driver.execute("mobile: activeAppInfo");
    const bundleId = info?.bundleId || "";
    if (bundleId.includes("com.apple.mobilesafari")) return true;
    await driver.pause(300);
  }
  return false;
}

export async function isSafariErrorPage(driver) {
  const errorTexts = [
    "Can’t Open Page"
  ];

  for (const t of errorTexts) {
    const el = await driver.$(
      "accessibility id:Can’t Open Page"
    );
    if (await el.isExisting()) return true;
  }
  return false;
}

export async function returnToApp(driver, appBundleId) {
  if (!appBundleId) throw new Error("appBundleId is required to return to app");
  await driver.execute("mobile: activateApp", { bundleId: appBundleId });
}

export async function isInAppError(driver) {
  const errorEl = await driver.$(
    `-ios predicate string:
      (type == 'XCUIElementTypeStaticText' AND (label CONTAINS 'Something went wrong' OR label CONTAINS 'Try again'))
      OR (type == 'XCUIElementTypeButton' AND (label CONTAINS 'Retry' OR name CONTAINS 'Retry'))`
  );
  return await errorEl.isExisting();
}

export async function waitForLoadOrFail(driver, contentLocator, timeoutMs = 8000) {
  const content = await driver.$(contentLocator);
  const end = Date.now() + timeoutMs;

  while (Date.now() < end) {
    if (await isInAppError(driver)) {
      return { ok: false, reason: "Error UI shown" };
    }
    if (await content.isExisting()) {
      return { ok: true };
    }
    await driver.pause(250);
  }

  return { ok: false, reason: "Timed out waiting for destination" };
}

export async function isInAppWebViewBroken(driver, timeout = 8000) {
  // // Wait for webview to appear
  // const webview = await driver.$(
  //   "-ios predicate string: type == 'XCUIElementTypeWebView'"
  // );
  // await webview.waitForExist({ timeout });

  // Find the 4th XCUIElementTypeOther after the WebView
  const marker = await driver.$("//XCUIElementTypeWindow/XCUIElementTypeOther[2]/XCUIElementTypeOther[2]/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther[1]/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeWebView/XCUIElementTypeWebView/XCUIElementTypeWebView/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther/XCUIElementTypeOther");
  await marker.waitForExist({ timeout });

  const name = (await marker.getAttribute("name")) || "";
  return name.trim() === "";
}

export async function closeWebViewWithDone(driver, timeout = 5000) {
  const doneBtn = await driver.$(
    "-ios predicate string: type == 'XCUIElementTypeOther' AND name == 'Done' AND label == 'Done'"
  );

  if (await doneBtn.waitForExist({ timeout })) {
    await doneBtn.click();
    await driver.pause(600);
    return true;
  }

  throw new Error("Done button not found to close WebView");
}