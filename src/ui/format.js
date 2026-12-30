const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'long' });

export const usd = cents => money.format(cents / 100);
export const timestamp = instant => date.format(new Date(instant));
