import { remote } from "webdriverio";
import crypto from "node:crypto";
import fs from "node:fs";
import {
  waitForPossibleSafari,
  isSafariErrorPage,
} from "../appium-brokenlinks/ios-helpers.js";

const APP_BUNDLE_ID = "com.techieminion.brokenlink.brokenlink";

const opts = {
  path: "/",
  port: 4723,
  logLevel: "warn",
  capabilities: {
    platformName: "iOS",
    "appium:udid": "EF1571C3-7A99-4288-B891-8172500DBCF3",
    "appium:automationName": "XCUITest",
    "appium:includeSafariInWebviews": true,
    "appium:newCommandTimeout": 3600,
    "appium:connectHardwareKeyboard": true,
    // strongly recommended so you can always come back from Safari:
    "appium:bundleId": APP_BUNDLE_ID,
  },
};

const conservativeScroll = 0;

// ---------- shared helpers ----------
async function fingerprint(el, driver) {
  const name = (await el.getAttribute("name")) || "";
  const label = (await el.getAttribute("label")) || "";
  const value = (await el.getAttribute("value")) || "";

  // getRect is usually available on element; your getElementRect also works
  // let rect = { x: 0, y: 0, width: 0, height: 0 };
  // try {
  //   rect = await el.getRect();
  // } catch {
  //   rect = await driver.getElementRect(el.elementId);
  // }

  //const raw = `${name}|${label}|${value}|${rect.x},${rect.y},${rect.width},${rect.height}`;
  const raw = `${name}|${label}|${value}`;
  return crypto.createHash("sha1").update(raw).digest("hex");
}

async function labelOf(el) {
  return (
    (await el.getAttribute("label")) ||
    (await el.getAttribute("name")) ||
    (await el.getAttribute("value")) ||
    "(no label)"
  );
}

async function returnToApp(driver) {
  await driver.execute("mobile: activateApp", { bundleId: APP_BUNDLE_ID });
  await driver.pause(800);
}

// A more reliable "back" inside your app than driver.back() sometimes:
async function goBackInApp(driver) {
  const backBtn = await driver.$(
    "-ios predicate string: type == 'XCUIElementTypeButton' AND (label CONTAINS 'Back' OR name CONTAINS 'Back') AND visible == 1"
  );
  if (await backBtn.isExisting()) {
    await backBtn.click();
  } else {
    await driver.back();
  }
  await driver.pause(600);
}

// Basic scroll (detail view + list view)
async function swipeUp(driver, durationMs = 600) {
  const { width, height } = await driver.getWindowSize();
  const x = Math.floor(width * 0.5);
  const y1 = Math.floor(height * 0.75);
  const y2 = Math.floor(height * 0.25);

  await driver.performActions([
    {
      type: "pointer",
      id: "finger1",
      parameters: { pointerType: "touch" },
      actions: [
        { type: "pointerMove", duration: 0, x, y: y1 },
        { type: "pointerDown", button: 0 },
        { type: "pause", duration: 100 },
        { type: "pointerMove", duration: durationMs, x, y: y2 },
        { type: "pointerUp", button: 0 },
      ],
    },
  ]);
  await driver.releaseActions();
  await driver.pause(500);
}

// ---------- LIST PAGE: find cards ----------
async function getAllCards(driver) {
  /**
   * Replace this with YOUR card locator.
   * Common patterns:
   * - XCUIElementTypeButton (table/list)
   * - XCUIElementTypeOther with a specific name/label
   */
  return await driver.$$(
    "-ios predicate string: type == 'XCUIElementTypeButton' AND name BEGINSWITH 'Card ' AND visible == 1"
  );
}

// ---------- DETAIL PAGE: find "links" inside card detail ----------
async function getAllDetailLinkTargets(driver) {
  /**
   * Replace/expand this depending on your UI.
   * For "links" inside detail, common tappables are:
   * - Buttons
   * - Links
   * - StaticText that is hittable (sometimes)
   */
  return await driver.$$(
    "-ios predicate string: visible == 1 AND (type == 'XCUIElementTypeButton' OR type == 'XCUIElementTypeLink')"
  );
}

/**
 * In a single card detail screen:
 * - crawl tappable link targets (and scroll within the detail)
 * - click each
 * - if Safari opens -> check error page
 * - come back to app
 * - return to detail and continue
 */
async function checkDetailLinks(driver, cardLabel, brokenLinks) {
  const visitedDetail = new Set();
  let loopSafety = 0;
  let noNewRounds = 0;

  while (loopSafety++ < 10) {
    const targets = await getAllDetailLinkTargets(driver);
    let foundNew = false;

    for (let i = 0; i < targets.length; i++) {
      const freshTargets = await getAllDetailLinkTargets(driver);
      if (i >= freshTargets.length) break;

      const el = freshTargets[i];
      if (!(await el.isDisplayed())) continue;

      const fp = await fingerprint(el, driver);
      if (visitedDetail.has(fp)) continue;

      visitedDetail.add(fp);
      foundNew = true;

      const linkLabel = await labelOf(el);
      
      if (linkLabel.startsWith("Cards")) {
        console.log(`   ⏭️ Skipping card navigation link: ${linkLabel}`);
        continue;
      }

      try {
        await el.click();

        const safariOpened = await waitForPossibleSafari(driver, 8000);
        let isBroken = false;

        if (safariOpened) {
          isBroken = await isSafariErrorPage(driver);
          await returnToApp(driver);

          // IMPORTANT: after returning from Safari, you want to be sure you’re back on the detail screen.
          // If your app sometimes returns to list, you may need a guard here (see note below).
        } else {
          // Link navigated within the app; optional validation logic can go here.
          // For now just back out.
          await goBackInApp(driver);
        }

        console.log(`      => ${isBroken ? "❌ BROKEN" : "✅ OK"}`);

        if (isBroken) {
          brokenLinks.push({
            card: cardLabel,
            link: linkLabel,
            where: "detail",
          });
        }
      } catch (err) {
        brokenLinks.push({
          card: cardLabel,
          link: linkLabel,
          where: "detail",
          reason: err.message,
        });

        // recover best-effort
        await returnToApp(driver);
      }
    }

    if (!foundNew) noNewRounds++;
    else noNewRounds = 0;

    // stop after a couple scrolls with nothing new in detail
    if (noNewRounds >= conservativeScroll) break;

    // scroll within detail to discover more links
    await swipeUp(driver);
  }

  console.log(`   ✅ Finished detail links for card: ${cardLabel} (tested ${visitedDetail.size})`);
}

// ---------- main ----------
(async () => {
  const driver = await remote(opts);

  const visitedCards = new Set();
  const brokenLinks = [];

  let listLoopSafety = 0;
  let listNoNewRounds = 0;

  while (listLoopSafety++ < 60) {
    const cards = await getAllCards(driver);
    console.log(`\n[LIST ROUND ${listLoopSafety}] cardsFound=${cards.length} visitedCards=${visitedCards.size}`);

    for (let i = 0; i < Math.min(cards.length, 10); i++) {
      const c = cards[i];
      const name = (await c.getAttribute("name")) || "";
      const label = (await c.getAttribute("label")) || "";
      const value = (await c.getAttribute("value")) || "";
      const fp = await fingerprint(c, driver);
      console.log(`  [${i}] name="${name}" label="${label}" value="${value}" fp=${fp.slice(0,8)}`);
    }

    let foundNewCard = false;

    for (const card of cards) {
      if (!(await card.isDisplayed())) continue;

      const fp = await fingerprint(card, driver);
      if (visitedCards.has(fp)) continue;

      visitedCards.add(fp);
      foundNewCard = true;

      const cardLabel = await labelOf(card);
      console.log(`\n🧩 Card: ${cardLabel}`);

      // open card detail
      await card.click();
      await driver.pause(800);

      // check links inside detail
      await checkDetailLinks(driver, cardLabel, brokenLinks);

      // go back to list
      await goBackInApp(driver);
    }

    if (!foundNewCard) listNoNewRounds++;
    else listNoNewRounds = 0;

    if (listNoNewRounds >= conservativeScroll) break;

    // scroll list to load more cards
    await swipeUp(driver);
  }

  // report
  console.log("\n===== FINAL REPORT =====");
  console.log(`Cards tested: ${visitedCards.size}`);
  console.log(`Broken links: ${brokenLinks.length}`);

  brokenLinks.forEach((b, i) => {
    console.log(`${i + 1}. Card="${b.card}" Link="${b.link}" ${b.reason ? `Reason=${b.reason}` : ""}`);
  });

  fs.writeFileSync("broken-links-report.json", JSON.stringify({ cardsTested: visitedCards.size, brokenLinks }, null, 2));

  await driver.deleteSession();
})();
