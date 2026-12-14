import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api-client";
import type { Project } from "./types";

/** Projects for the picker; the first one is selected until the admin chooses another. */
export function useProjectPicker() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<Project[]>("GET", "/v1/projects") });
  const [chosen, setChosen] = useState<string | null>(null);
  const slug = chosen ?? projects.data?.[0]?.slug ?? null;
  return { projects, slug, setSlug: setChosen };
}
