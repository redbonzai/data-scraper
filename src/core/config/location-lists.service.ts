import { Inject, Injectable } from "@nestjs/common";
import { ConfigError } from "../error/app-error.js";
import type { LocationList } from "./location-lists.js";

export const LOCATION_LISTS = Symbol("LOCATION_LISTS");

/** Named location lists from config/locations (loaded once at startup). */
@Injectable()
export class LocationListsService {
  constructor(@Inject(LOCATION_LISTS) private readonly lists: Map<string, LocationList>) {}

  names(): string[] {
    return [...this.lists.keys()].sort();
  }

  /** Locations in a list; throws ConfigError naming the available lists when it doesn't exist. */
  resolve(name: string): string[] {
    const list = this.lists.get(name);
    if (!list) {
      const available = `available: ${this.names().join(", ") || "(none)"}`;
      throw new ConfigError(`Unknown location list "${name}" (${available})`, [available]);
    }
    return [...list.locations];
  }
}
