import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConflictError } from "@core/error";
import { SuppressionsService } from "@domains/compliance";
import { OUTREACH_CLOCK, OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { OutreachLinksService } from "./links.service.js";

/** What happens when someone clicks a link in an outreach email. */
@Injectable()
export class PublicLinksService {
  private readonly logger = new Logger(PublicLinksService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    private readonly links: OutreachLinksService,
    private readonly suppressions: SuppressionsService,
    @Inject(OUTREACH_CLOCK) private readonly now: () => Date,
  ) {}

  /** The media kit address to redirect to, after counting the click; null for a bad link. */
  async mediaKit(token: string): Promise<string | null> {
    const id = this.links.verify("media-kit", token);
    const d = id ? await this.repo.findDraft(id) : null;
    if (!d) return null;
    await this.repo.recordClick(d.id, this.now());
    return (await this.repo.findCampaign(d.campaignId))?.mediaKitUrl ?? null;
  }

  /** The address an unsubscribe link is for (to show before confirming); null for a bad link. */
  async unsubscribeTarget(token: string): Promise<string | null> {
    const id = this.links.verify("unsubscribe", token);
    return id ? ((await this.repo.findDraft(id))?.contactEmail ?? null) : null;
  }

  /** Adds the address to the do-not-contact list at once (RFC 8058 one-click, or the confirm button). */
  async unsubscribe(token: string): Promise<string | null> {
    const id = this.links.verify("unsubscribe", token);
    const d = id ? await this.repo.findDraft(id) : null;
    if (!d) return null;
    await this.suppressions
      .create(
        { kind: "email", value: d.contactEmail, reason: `Unsubscribed from outreach (${d.companyName})` },
        null,
      )
      .catch((e: unknown) => {
        if (!(e instanceof ConflictError)) throw e;
      });
    await this.repo.markUnsubscribed(d.id, this.now());
    this.logger.log(`Unsubscribed ${d.contactEmail}`);
    return d.contactEmail;
  }
}
