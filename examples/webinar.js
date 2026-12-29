import { channels, estimate, recommend, summarize } from '../src/planner/recommendations.js';
import { requireApprovedPlan, checkContent } from '../src/planner/review.js';
import { templates } from '../src/planner/templates.js';

const brief = {
  eventType: 'webinar', program: 'Online MBA', title: 'Online MBA information session',
  startsAt: 'Jan 14, 2027 at 6 pm ET', audience: 'Working professionals',
  registrationGoal: 100, paidBudgetCents: 400000,
};
const options = recommend(brief);
for (const option of options) {
  option.selected = option.id !== 'retargeting';
  console.log(channels[option.id].label, '$' + option.budgetCents / 100, estimate(option), 'registrations');
}
console.log('Initial selection', summarize(brief, options));
options.find(option => option.id === 'meta').budgetCents += 10000;
const selection = summarize(brief, options);
console.log('After adding $100 to Meta', selection);

// Use a fixture to preview the offline generator. Real approvals require a Marketing action.
const approvedFixture = { status: 'approved', revision: 1, channels: selection.channels };
for (const key of requireApprovedPlan(approvedFixture)) {
  const content = await templates.generate(brief, key);
  console.log(key, content, checkContent(key, content));
}
