import { channels } from './recommendations.js';

// TextGenerator.generate(brief, key, variant) returns one editable content object.
// The caller owns selection, asset versions and approvals. A provider only supplies content.
export const templates = {
  async generate(brief, key, variant = 0) {
    const { title, program, startsAt, audience, eventType } = brief;
    const alternate = variant % 2 === 1;
    if (key === 'landing') {
      return {
        title,
        body: `Join Connected University on ${startsAt} for our ${program} ${eventType}. ` +
          `This session is designed for ${audience.toLowerCase()}. ` +
          (alternate ? 'Bring your questions about the curriculum.' : 'Meet the team and learn how to apply.'),
        cta: alternate ? 'Save your spot' : 'Register for the event',
      };
    }
    if (key === 'form') {
      return {
        title: alternate ? `Save a spot for ${title}` : `Register for ${title}`,
        fields: [
          { id: 'name', type: 'text', label: 'Full name' },
          { id: 'email', type: 'email', label: 'Email address' },
          { id: 'emailConsent', type: 'checkbox', label: 'I agree to receive email from Connected University.' },
        ],
      };
    }
    if (!Object.hasOwn(channels, key)) throw new Error('Unknown asset.');
    const headlines = {
      google: ['Explore your study options', 'Meet the admissions team'],
      meta: ['Curious about the program?', 'Join our upcoming event'],
      linkedin: ['Connect your work to your studies', 'Explore the curriculum with faculty'],
      retargeting: ['Still considering the program?', 'Return for a closer look'],
    };
    return {
      headline: headlines[key][alternate ? 1 : 0],
      description: alternate ? `Learn more about ${program}. Register for the ${eventType}.`
        : `Join our ${program} ${eventType} on ${startsAt}. Save your spot.`,
    };
  },
};
