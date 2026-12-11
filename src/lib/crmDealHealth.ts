/**
 * Which open deals need attention: nothing has happened on them for a while,
 * or the date they were expected to close has passed.
 *
 * The rule itself is kept where the server reads it too (the weekly reminder
 * about deals going cold uses the very same one), so the page and the
 * reminder can never disagree.
 */
export { dealHealth, IDLE_DAYS, type DealHealth } from '../../api/_reminders/shared/dealHealth';
