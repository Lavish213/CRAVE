import { create } from 'zustand';
import { PlaceOut } from '../api/places';
import { SearchInterpretation } from '../api/search';

export type SearchScope = 'all' | 'craves' | 'ranked';

interface SearchMapHandoff {
  query: string;
  searchSessionId?: string;
  interpretation?: SearchInterpretation;
  items: PlaceOut[];
  scope: SearchScope;
  // Overrides the "Results for "<query>"" banner text on the Contextual Map
  // for a non-search handoff (e.g. Feed's "Map these picks"), where `query`
  // isn't a real search string.
  label?: string;
}

interface DiscoveryContextStore {
  searchMapHandoff: SearchMapHandoff | null;
  setSearchMapHandoff: (handoff: SearchMapHandoff) => void;
  clearSearchMapHandoff: () => void;
  // Doctrine (CRAVE_TARGET_SCREEN_REGISTRY.md §2.2): Craves gets a "view on
  // map" entry into the already-built 'saved' viewMode on the Contextual
  // Map, same as Search's own handoff above -- just a one-shot seed for
  // which mode the map should open in, not an ongoing data payload like
  // search's handoff, so a plain flag is enough. Consumed and cleared by
  // MapScreenCore on mount rather than left sticky, so a later unrelated
  // navigation to Map (e.g. the tab/search path) never re-triggers it.
  requestSavedMapView: boolean;
  setRequestSavedMapView: () => void;
  clearRequestSavedMapView: () => void;
}

export const useDiscoveryContextStore = create<DiscoveryContextStore>((set) => ({
  searchMapHandoff: null,
  setSearchMapHandoff: (searchMapHandoff) => set({ searchMapHandoff }),
  clearSearchMapHandoff: () => set({ searchMapHandoff: null }),
  requestSavedMapView: false,
  setRequestSavedMapView: () => set({ requestSavedMapView: true }),
  clearRequestSavedMapView: () => set({ requestSavedMapView: false }),
}));
