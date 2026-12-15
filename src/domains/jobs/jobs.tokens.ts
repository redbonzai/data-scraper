export const JOB_POSTING_REPOSITORY = Symbol("JOB_POSTING_REPOSITORY");
/** Optional clock override (tests). Unbound in production, so the default applies. */
export const JOBS_CLOCK = Symbol("JOBS_CLOCK");
export const HIRING_CONTACT_REPOSITORY = Symbol("HIRING_CONTACT_REPOSITORY");
/** BullMQ queue with one job per posting whose hiring contact is to be found (job id = contact-<postingId>). */
export const HIRING_CONTACTS_QUEUE = "hiring-contacts";
