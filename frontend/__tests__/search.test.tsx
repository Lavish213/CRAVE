// Recommendation Ledger: Search-session instrumentation. Locks in the
// actual invariants from the spec -- an impression logs on genuine
// exposure (scrolled into view via FlashList's own viewability callback),
// not the instant a query's results are retrieved from the backend; a
// selection logs its real position/query/session; the same result isn't
// re-logged for the same query, but exposure tracking does reset for a
// genuinely new one.
import React from 'react';
import { RefreshControl } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SearchScreen from '../app/(tabs)/search';
import { FlashList } from '@shopify/flash-list';
import { searchPlaces } from '../src/api/search';
import { useDiscoveryContextStore } from '../src/stores/discoveryContextStore';
import { useCityStore } from '../src/stores/cityStore';
import { logRecommendationEvent, logRecommendationEvents } from '../src/utils/recommendationEventQueue';
import { useLocationStatus } from '../src/hooks/useLocation';
import { useRecentSearchesStore } from '../src/stores/recentSearchesStore';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('../src/api/search', () => ({
  searchPlaces: jest.fn(),
}));
jest.mock('../src/hooks/useLocation', () => ({
  useLocationStatus: jest.fn(() => ({ status: 'denied', coords: null, updatedAt: null })),
}));
jest.mock('../src/hooks/useTrending', () => ({
  useTrendingWithRefresh: () => [[], false, jest.fn()],
}));
jest.mock('../src/api/cities', () => ({
  fetchCities: jest.fn().mockResolvedValue([]),
}));
jest.mock('../src/hooks/usePrefetchPlace', () => ({
  usePrefetchPlace: () => jest.fn(),
}));
jest.mock('../src/utils/recommendationEventQueue', () => ({
  logRecommendationEvent: jest.fn(),
  logRecommendationEvents: jest.fn(),
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'test-search-session-id'),
}));

const mockedSearchPlaces = searchPlaces as jest.MockedFunction<typeof searchPlaces>;
const mockedUseLocationStatus = useLocationStatus as jest.Mock;
const mockedLogOne = logRecommendationEvent as jest.Mock;
const mockedLogMany = logRecommendationEvents as jest.Mock;

const SF_CITY = { id: 'city-sf', name: 'San Francisco', slug: 'san-francisco', lat: 37.7749, lng: -122.4194 };

function makePlace(id: string, rank_percentile: number | null = 0.8, overrides: any = {}) {
  return { id, name: id, category: 'Italian', categories: ['Italian'], price_tier: 2, rank_percentile, ...overrides } as any;
}

function makeSearchResult(items: any[], overrides: Record<string, unknown> = {}) {
  return {
    total: items.length,
    page: 1,
    page_size: Math.max(1, items.length),
    items,
    interpretation: {
      original_query: 'query', lookup_query: 'query', price_tier: null,
      required_categories: [], hard_constraints: [],
      unsupported_hard_constraints: [], context: [], required_amenities: [], uncertain: false,
    },
    exact_match_id: null,
    relaxed_constraints: [],
    ...overrides,
  };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SearchScreen />
    </QueryClientProvider>,
  );
}

describe('SearchScreen — zero-query state (Search Screen Contract §5/§6)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    useRecentSearchesStore.setState({ queries: [] });
  });

  it('is never empty on a cold start: shows the intent shortcut and city selector even with no recent searches and no city loaded yet', () => {
    useCityStore.setState({ selectedCity: null, cities: [] });
    const { getByText, queryByText } = renderScreen();

    expect(getByText('What are you craving?')).toBeTruthy();
    // One of the four time-of-day shortcuts (intentShortcutForHour) always renders.
    expect(
      ['Breakfast nearby', 'Quick lunch', 'Afternoon coffee', 'Dinner tonight', 'Late-night eats']
        .some((label) => queryByText(label) !== null),
    ).toBe(true);
    // No recent searches yet -- that section is correctly absent, not broken.
    expect(queryByText('RECENT SEARCHES')).toBeNull();
    // No cities loaded yet (e.g. this tab opened before the root layout's
    // initCities() resolves) -- the CITY label still renders, but
    // CitySelectorStrip itself correctly renders nothing rather than an
    // empty strip, per its own `cities.length === 0 -> null` guard.
    expect(getByText('CITY')).toBeTruthy();
    expect(queryByText('San Francisco')).toBeNull();
    expect(queryByText('📍 Near Me')).toBeNull();
  });

  it('shows recent searches and the city selector once both are available', () => {
    useCityStore.setState({ selectedCity: null, cities: [SF_CITY] });
    useRecentSearchesStore.setState({ queries: ['ramen', 'tacos'] });
    const { getByText } = renderScreen();

    expect(getByText('What are you craving?')).toBeTruthy();
    expect(getByText('RECENT SEARCHES')).toBeTruthy();
    expect(getByText('ramen')).toBeTruthy();
    expect(getByText('tacos')).toBeTruthy();
    expect(getByText('CITY')).toBeTruthy();
    expect(getByText('San Francisco')).toBeTruthy();
  });
});

describe('SearchScreen — location status copy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
    mockedSearchPlaces.mockResolvedValue(makeSearchResult([]));
  });

  it('tells the user location is still resolving, distinct from a terminal no-location state', () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'resolving', coords: null, updatedAt: null });
    const { getByText } = renderScreen();
    expect(getByText('Searching everywhere — finding your location…')).toBeTruthy();
  });

  it('shows the plain no-location copy once resolution has actually finished (denied)', () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    const { getByText } = renderScreen();
    expect(getByText('Searching everywhere')).toBeTruthy();
  });

  it('shows the nearest-first copy once granted', () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'granted', coords: { lat: 1, lng: 2 }, updatedAt: Date.now() });
    const { getByText } = renderScreen();
    expect(getByText('Searching everywhere, nearest first')).toBeTruthy();
  });
});

describe('SearchScreen — debounce, clear, and retry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
  });

  it('cancels a pending debounce timer on clear, so a stale query never resurrects', async () => {
    mockedSearchPlaces.mockResolvedValue(makeSearchResult([]));
    const { getByLabelText, queryByLabelText } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('pizza');
    });
    fireEvent.press(getByLabelText('Clear search'));
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(mockedSearchPlaces).not.toHaveBeenCalled();
    expect(queryByLabelText('Clear search')).toBeNull();
  });

  it('retry button actually refetches the failed query, not a no-op', async () => {
    // A real backend error response (status 500), not a bare network
    // Error -- the latter is now classified as offline (no `.response`
    // at all) and shows different copy; see errorMessageFor in
    // SearchScreen.tsx.
    const serverErr: any = new Error('server error');
    serverErr.response = { status: 500 };
    mockedSearchPlaces.mockRejectedValueOnce(serverErr);
    const { getByLabelText, findByText } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('ramen');
    });
    await findByText("Couldn't search right now.", {}, { timeout: 5000 });
    expect(mockedSearchPlaces).toHaveBeenCalledTimes(1);

    mockedSearchPlaces.mockResolvedValueOnce(makeSearchResult([makePlace('p0')]));
    fireEvent.press(await findByText('Try again'));

    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalledTimes(2));
    expect(await findByText('1 result')).toBeTruthy();
  });

  it('keeps cached results visible and labels them stale when refresh fails', async () => {
    mockedSearchPlaces
      .mockResolvedValueOnce(makeSearchResult([makePlace('p0')]))
      .mockRejectedValueOnce(new Error('offline'));
    const { getByLabelText, findByText, UNSAFE_getByType } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));
    expect(await findByText('1 result')).toBeTruthy();

    await act(async () => {
      await UNSAFE_getByType(RefreshControl).props.onRefresh();
    });

    expect(await findByText('Showing saved search results — pull to retry.')).toBeTruthy();
    expect(getByLabelText(/^p0,/)).toBeTruthy();
  });

  it('shows offline-specific copy for a genuine connectivity failure (no response at all)', async () => {
    mockedSearchPlaces.mockRejectedValueOnce(new Error('network unreachable'));
    const { getByLabelText, findByText } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('ramen');
    });

    expect(await findByText("Can't reach CRAVE — check your connection.")).toBeTruthy();
  });

  it('surfaces the rate-limit-specific message on a 429, instead of the generic search-failure copy', async () => {
    const rateLimited: any = new Error('Rate limit reached. Please wait a moment.');
    rateLimited.response = { status: 429 };
    mockedSearchPlaces.mockRejectedValueOnce(rateLimited);
    const { getByLabelText, findByText } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('ramen');
    });

    expect(await findByText("You're doing that too fast — wait a moment and try again.")).toBeTruthy();
  });
});

describe('SearchScreen — radius filter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
    mockedSearchPlaces.mockResolvedValue(makeSearchResult([makePlace('p0')]));
  });

  it('shows no distance chips at all without a resolved location', async () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    const { getByLabelText, queryByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalled());

    expect(queryByText('Any distance')).toBeNull();
  });

  it('sends the selected radius_miles once a location is known, and omits it before a distance is picked', async () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'granted', coords: { lat: 1, lng: 2 }, updatedAt: Date.now() });
    const { getByLabelText, findByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalled());
    expect(mockedSearchPlaces.mock.calls[0][0].radius_miles).toBeUndefined();

    fireEvent.press(await findByText('3 mi'));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalledTimes(2));
    expect(mockedSearchPlaces.mock.calls[1][0].radius_miles).toBe(3);
  });

  it('shows the radius relaxation message only when the backend actually relaxed it', async () => {
    mockedUseLocationStatus.mockReturnValue({ status: 'granted', coords: { lat: 1, lng: 2 }, updatedAt: Date.now() });
    mockedSearchPlaces.mockResolvedValue(makeSearchResult([makePlace('p0')], { relaxed_constraints: ['radius'] }));
    const { getByLabelText, findByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));

    expect(await findByText(/showing farther matches too/)).toBeTruthy();
  });
});

describe('SearchScreen — Wave 5 intent and map handoff', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDiscoveryContextStore.getState().clearSearchMapHandoff();
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
  });

  it('uses a bounded first page and expands only when Show more is pressed', async () => {
    const items = [makePlace('p0')];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(items, { total: 30 }));
    const { getByLabelText, findByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalled());
    expect(mockedSearchPlaces.mock.calls[0][0].page_size).toBe(8);

    fireEvent.press(await findByText('Show more'));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalledTimes(2));
    expect(mockedSearchPlaces.mock.calls[1][0].page_size).toBe(16);
  });

  it('hands the exact displayed result order to Map without reranking', async () => {
    const items = [makePlace('p2'), makePlace('p1')];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(items));
    const { getByLabelText, findByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('pizza'));
    fireEvent.press(await findByText('Map these results'));

    expect(useDiscoveryContextStore.getState().searchMapHandoff?.items.map((item) => item.id)).toEqual(['p2', 'p1']);
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/map');
  });

  it('bypasses the list for an exact-name match only after explicit submit', async () => {
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(
      [makePlace('nido', 0.9, { name: "Nido's Backyard" })],
      { exact_match_id: 'nido' },
    ));
    const { getByLabelText } = renderScreen();
    const input = getByLabelText('Search input');

    act(() => input.props.onChangeText("Nido's Backyard"));
    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalled());
    expect(mockPush).not.toHaveBeenCalledWith('/place/nido');

    act(() => input.props.onSubmitEditing());
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/place/nido'));
  });
});

describe('SearchScreen — Reason Block labeling (Search Screen Contract §6)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
  });

  it('labels the top result "Best match for you", a proven mid-tier result "Safer pick", and a thin-evidence result "Worth exploring"', async () => {
    const items = [
      makePlace('p0', 0.97), // crave_pick, position 0 -> best match
      makePlace('p1', 0.5),  // solid, position 1 -> safer pick
      makePlace('p2', 0.1),  // new, position 2 -> worth exploring
    ];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(items));
    const { getByLabelText, findByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));

    expect(await findByText('Best match for you')).toBeTruthy();
    expect(await findByText('Fits this search best without relaxing what you asked for.')).toBeTruthy();
    expect(await findByText('Safer pick')).toBeTruthy();
    expect(await findByText('Worth exploring')).toBeTruthy();
  });

  it('never claims "Best match for you" for the top result when the query only matched after price was relaxed', async () => {
    const items = [makePlace('p0', 0.97)]; // would otherwise qualify as best match
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(items, { relaxed_constraints: ['price'] }));
    const { getByLabelText, findByText, queryByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('splurge dinner'));

    expect(await findByText('Safer pick')).toBeTruthy();
    expect(queryByText('Best match for you')).toBeNull();
  });

  it('never renders Decision Session\'s vocabulary on Search results', async () => {
    const items = [makePlace('p0', 0.97), makePlace('p1', 0.5), makePlace('p2', 0.1)];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(items));
    const { getByLabelText, findByText, queryByText } = renderScreen();

    act(() => getByLabelText('Search input').props.onChangeText('ramen'));
    await findByText('Best match for you');

    expect(queryByText('Best fit')).toBeNull();
    expect(queryByText('Safe bet')).toBeNull();
    expect(queryByText('Wildcard')).toBeNull();
  });
});

describe('SearchScreen — Recommendation Ledger instrumentation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseLocationStatus.mockReturnValue({ status: 'denied', coords: null, updatedAt: null });
    useCityStore.setState({ selectedCity: SF_CITY, cities: [SF_CITY] });
  });

  it('logs one impression batch, capped and positioned, the first time a query\'s results arrive', async () => {
    const results = Array.from({ length: 3 }, (_, i) => makePlace(`p${i}`, 0.5 + i / 10));
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(results));

    const { getByLabelText } = renderScreen();
    const input = getByLabelText('Search input');

    act(() => {
      input.props.onChangeText('pizza');
    });

    await waitFor(() => expect(mockedSearchPlaces).toHaveBeenCalled(), { timeout: 2000 });
    await waitFor(() => expect(mockedLogMany).toHaveBeenCalledTimes(1));

    const logged = mockedLogMany.mock.calls[0][0];
    expect(logged).toHaveLength(3);
    expect(logged[0]).toMatchObject({
      surface: 'search', event_type: 'impression', place_id: 'p0', position: 0,
      rank_percentile: 0.5, query: 'pizza', city_id: 'city-sf',
    });
    expect(logged[1].position).toBe(1);
    expect(logged.every((e: any) => typeof e.search_session_id === 'string')).toBe(true);
  });

  it('does not re-log a result already exposed for the current query when viewability fires again', async () => {
    const results = [makePlace('p0')];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(results));
    const { getByLabelText, UNSAFE_getAllByType } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('pizza');
    });
    await waitFor(() => expect(mockedLogMany).toHaveBeenCalled());
    const callsAfterInitialExposure = mockedLogMany.mock.calls.length;

    const resultsList = UNSAFE_getAllByType(FlashList).slice(-1)[0];
    act(() => {
      resultsList.props.onViewableItemsChanged({
        viewableItems: [{ item: results[0], key: 'p0', index: 0, isViewable: true, timestamp: Date.now() }],
      });
    });

    expect(mockedLogMany.mock.calls.length).toBe(callsAfterInitialExposure);
  });

  it('resets exposure tracking for a genuinely new query, even if the same place reappears', async () => {
    mockedSearchPlaces.mockResolvedValueOnce(makeSearchResult([makePlace('p0')]));
    const { getByLabelText } = renderScreen();

    act(() => {
      getByLabelText('Search input').props.onChangeText('pizza');
    });
    await waitFor(() => expect(mockedLogMany).toHaveBeenCalled());
    const callsAfterFirstQuery = mockedLogMany.mock.calls.length;

    mockedSearchPlaces.mockResolvedValueOnce(makeSearchResult([makePlace('p0')]));
    act(() => {
      getByLabelText('Search input').props.onChangeText('burger');
    });

    await waitFor(() => expect(mockedLogMany.mock.calls.length).toBeGreaterThan(callsAfterFirstQuery));
  });

  it('logs a click with the real position, query, and search_session_id on selection', async () => {
    const results = [makePlace('p0', 0.9), makePlace('p1', 0.4)];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(results));

    const { getByLabelText } = renderScreen();
    act(() => {
      getByLabelText('Search input').props.onChangeText('ramen');
    });
    await waitFor(() => expect(mockedLogMany).toHaveBeenCalledTimes(1));

    fireEvent.press(getByLabelText(/^p1,/));

    expect(mockedLogOne).toHaveBeenCalledWith(
      expect.objectContaining({
        surface: 'search', event_type: 'click', place_id: 'p1', position: 1,
        query: 'ramen', city_id: 'city-sf',
      }),
    );
    expect(mockPush).toHaveBeenCalledWith('/place/p1?reason_role=safer_pick&reason_source=search');
  });

  it('narrows results by an active filter, keeps a filtered-in item\'s click position tied to its real position in the full results, and clears from the zero-match empty state', async () => {
    const results = [
      makePlace('p0', 0.9, { categories: ['Italian'], price_tier: 2 }),
      makePlace('p1', 0.7, { categories: ['Thai'], price_tier: 1 }),
      makePlace('p2', 0.5, { categories: ['Thai'], price_tier: 3 }),
    ];
    mockedSearchPlaces.mockResolvedValue(makeSearchResult(results));

    const { getByLabelText, getByText, queryByText } = renderScreen();
    act(() => {
      getByLabelText('Search input').props.onChangeText('food');
    });
    await waitFor(() => expect(mockedLogMany).toHaveBeenCalledTimes(1));

    fireEvent.press(getByLabelText('Filter results'));
    fireEvent.press(getByLabelText('Thai'));
    // Activating a filter now also widens the fetch (page_size -> the
    // backend's max) so a real match outside the small default page
    // doesn't read as "no matches" -- that's a real refetch, not just a
    // client-side re-filter, so this has to actually wait for it.
    await waitFor(() => expect(getByLabelText(/^p1,/)).toBeTruthy());
    expect(getByLabelText(/^p2,/)).toBeTruthy();
    expect(() => getByLabelText(/^p0,/)).toThrow();

    fireEvent.press(getByLabelText(/^p1,/));
    expect(mockedLogOne).toHaveBeenCalledWith(
      expect.objectContaining({ place_id: 'p1', position: 1 }),
    );

    fireEvent.press(getByLabelText('Price tier $$'));
    await waitFor(() => expect(getByText('No matches for these filters')).toBeTruthy());

    fireEvent.press(getByText('Clear filters'));
    await waitFor(() => expect(queryByText('No matches for these filters')).toBeNull());
    expect(getByLabelText(/^p0,/)).toBeTruthy();
  });
});
