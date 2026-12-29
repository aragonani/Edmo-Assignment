// Fictional planning assumptions. Only the Google Search limits come from the brief.
export const channels = {
  google: { label: 'Google Search', costCents: 4000, share: 40, headline: 30, description: 90 },
  meta: { label: 'Meta', costCents: 2500, share: 25, headline: 40, description: 125 },
  linkedin: { label: 'LinkedIn', costCents: 5000, share: 20, headline: 70, description: 150 },
  retargeting: { label: 'Retargeting', costCents: 2000, share: 15, headline: 30, description: 90 },
};

function checkCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError('Enter a non-negative budget in whole cents.');
  }
}

export function recommend(brief) {
  const { program, audience, eventType, paidBudgetCents } = brief;
  checkCents(paidBudgetCents);
  const event = eventType.toLowerCase();
  const targeting = {
    google: [`${audience} searching for ${program}`,
      `Offer the ${event} as a next step for people comparing ${program} options.`],
    meta: [`${audience} exploring degree programs`,
      `Preview the ${program} ${event} in their feed before they start searching.`],
    linkedin: [`${audience} interested in professional development`,
      `Use job interests to connect the ${program} ${event} with career goals.`],
    retargeting: [`${audience} who visited the program page without registering`,
      `Bring interested visitors back to finish signing up for the ${program} ${event}.`],
  };
  let remaining = paidBudgetCents;
  const entries = Object.entries(channels);
  return entries.map(([id, channel], index) => {
    const [target, reason] = targeting[id];
    const budgetCents = index === entries.length - 1
      ? remaining : Math.floor(paidBudgetCents * channel.share / 100);
    remaining -= budgetCents;
    return { id, target, reason, budgetCents, costCents: channel.costCents, selected: false };
  });
}

export function estimate({ id, budgetCents, costCents = channels[id]?.costCents }) {
  if (!Object.hasOwn(channels, id)) throw new Error('Unknown channel.');
  checkCents(budgetCents);
  if (!Number.isSafeInteger(costCents) || costCents <= 0) throw new RangeError('Invalid channel cost.');
  return Math.floor(budgetCents / costCents);
}

export function summarize(brief, options) {
  const selected = new Set();
  let spendCents = 0;
  let registrations = 0;
  for (const option of options) {
    if (option.selected !== true) continue;
    if (selected.has(option.id)) throw new Error('Duplicate channel.');
    registrations += estimate(option);
    spendCents += option.budgetCents;
    checkCents(spendCents);
    selected.add(option.id);
  }
  return {
    channels: [...selected], spendCents, registrations,
    remainingCents: brief.paidBudgetCents - spendCents,
    gap: Math.max(brief.registrationGoal - registrations, 0),
  };
}
