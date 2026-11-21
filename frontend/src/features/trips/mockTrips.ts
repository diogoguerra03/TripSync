import type { Trip } from './types';

// Cover photos: see assets/images/CREDITS.md.

/** Fictional placeholder data. To be replaced by the API (GET /trips). */
export const mockTrips: Trip[] = [
  {
    id: 'trip-1',
    destination: 'Lisbon',
    country: 'Portugal',
    startDate: '2027-03-12',
    endDate: '2027-03-18',
    participantsCount: 4,
    coverImage: require('../../../assets/images/destinations/lisbon.jpg'),
    coverColor: '#0E7C86',
  },
  {
    id: 'trip-2',
    destination: 'Kyoto',
    country: 'Japan',
    startDate: '2027-04-02',
    endDate: '2027-04-14',
    participantsCount: 2,
    coverImage: require('../../../assets/images/destinations/kyoto.jpg'),
    coverColor: '#C2410C',
  },
  {
    id: 'trip-3',
    destination: 'Reykjavik',
    country: 'Iceland',
    startDate: '2027-09-05',
    endDate: '2027-09-10',
    participantsCount: 1,
    coverColor: '#334E68',
  },
  {
    id: 'trip-4',
    destination: 'Marrakech',
    country: 'Morocco',
    startDate: '2026-05-20',
    endDate: '2026-05-27',
    participantsCount: 6,
    coverImage: require('../../../assets/images/destinations/marrakech.jpg'),
    coverColor: '#B45309',
  },
  {
    id: 'trip-5',
    destination: 'Banff',
    country: 'Canada',
    startDate: '2025-08-01',
    endDate: '2025-08-09',
    participantsCount: 3,
    coverImage: require('../../../assets/images/destinations/banff.jpg'),
    coverColor: '#2F6B4F',
  },
];
