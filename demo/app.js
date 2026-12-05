import { PremiumBondsClient, PremiumBondsError } from "../src/index.ts";

const form = document.querySelector("#lookup");
const mode = document.querySelector("#mode");
const sourceNote = document.querySelector("#source-note");
const holder = document.querySelector("#holder");
const method = document.querySelector("#method");
const raw = document.querySelector("#raw");
const output = document.querySelector("#response");
const status = document.querySelector("#status");

const liveEndpoint = DEMO_ENDPOINT && new URL(DEMO_ENDPOINT, window.location.href);
const liveOption = mode.querySelector('[value="live"]');
liveOption.disabled = !liveEndpoint;
if (!liveEndpoint) {
  sourceNote.textContent =
    "This deployment uses fictional data. Live lookups require a configured relay.";
}

function sampleFetch(_url, { body }) {
  const period = body.get("field_premium_bond_period");
  const currentPrize = { prize: "25", bond_number: "DEMO-101", date: "October 2026" };
  const history = {
    this_month: [currentPrize],
    last_six_month: [currentPrize, { prize: "50", bond_number: "DEMO-102", date: "August 2026" }],
    unclaimed_prize: [{ prize: "25", bond_number: "DEMO-103", date: "January 2024" }],
  };

  return Promise.resolve(
    Response.json({
      status: "win",
      header: "Sample prizes",
      tagline: "Fictional data for the demo",
      holder_number: body.get("field_premium_bond_number"),
      history: history[period],
    }),
  );
}

function describeError(error) {
  if (error instanceof PremiumBondsError) {
    const { code, message, httpStatus } = error;
    return { code, message, ...(httpStatus !== undefined && { httpStatus }) };
  }

  if (error instanceof AggregateError) {
    return { message: error.message, errors: error.errors.map(describeError) };
  }

  return { message: error instanceof Error ? error.message : "Lookup failed" };
}

mode.addEventListener("change", () => {
  const isLive = mode.value === "live";
  holder.value = isLive ? "" : "DEMO";
  output.textContent = "Run a lookup to see its response.";
  status.textContent = "Ready";
  sourceNote.textContent = isLive
    ? `Your holder number is sent through ${liveEndpoint.origin} to NS&I.`
    : "Sample data uses fictional prizes and makes no network requests.";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const holderNumber = holder.value.trim();
  if (!holderNumber) {
    holder.focus();
    return;
  }

  const isLive = mode.value === "live";
  const lookup = method.value;
  const includeRaw = raw.checked;
  for (const field of form.elements) {
    field.disabled = true;
  }
  output.textContent = "";
  status.textContent = "Checking…";

  try {
    const client = new PremiumBondsClient({
      holderNumber,
      ...(isLive ? { endpoint: liveEndpoint.href } : { fetch: sampleFetch, minIntervalMs: 0 }),
    });
    const result = await client[lookup]({ includeRaw });
    output.textContent = JSON.stringify(result, null, 2);
    status.textContent =
      result.checks && Object.values(result.checks).some((check) => check.status === "ERROR")
        ? "Partial result"
        : "Complete";
  } catch (error) {
    output.textContent = JSON.stringify(describeError(error), null, 2);
    status.textContent = "Lookup failed";
  } finally {
    for (const field of form.elements) {
      field.disabled = false;
    }
  }
});
