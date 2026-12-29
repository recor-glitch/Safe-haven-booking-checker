import { auth } from '@/auth';
import { buildBookingPageProperties, DEFAULT_NOTION_DB_ID } from '@/lib/notion.mjs';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const bookingRequestSchema = z.object({
  dbId: z.string().regex(/^[0-9a-f-]{32,36}$/i, 'A valid database ID is required.'),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'The current date must use YYYY-MM-DD format.'),
  booking: z.object({
    room: z.string().trim().min(1, 'Room is required.'),
    checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A valid check-in date is required.'),
    checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A valid check-out date is required.'),
    guestName: z.string().trim().min(1, 'Guest name is required.'),
    referedBy: z.string().trim().min(1, 'Refered by is required.'),
    totalAmount: z.string(),
    amountPaid: z.string(),
    pendingAmount: z.string(),
  }).refine((booking) => booking.checkOut > booking.checkIn, {
    message: 'Check-out must be later than check-in.',
  }),
});

const normalizeId = (id) => id.replace(/-/g, '').toLowerCase();
const isValidDate = (value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

async function readNotionResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function POST(request) {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  const allowedEmails = (process.env.ALLOWED_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  if (!email || !allowedEmails.includes(email)) {
    return NextResponse.json({ message: 'You are not authorized to add bookings.' }, { status: 403 });
  }

  let requestBody;
  try {
    requestBody = await request.json();
  } catch {
    return NextResponse.json({ message: 'The booking request must contain valid JSON.' }, { status: 400 });
  }

  const parsed = bookingRequestSchema.safeParse(requestBody);
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error.issues[0]?.message || 'Invalid booking details.' }, { status: 400 });
  }

  const { dbId, today, booking } = parsed.data;
  if (![today, booking.checkIn, booking.checkOut].every(isValidDate)) {
    return NextResponse.json({ message: 'Use valid calendar dates for the booking.' }, { status: 400 });
  }

  const databaseId = process.env.NOTION_DB_ID || DEFAULT_NOTION_DB_ID;
  if (normalizeId(dbId) !== normalizeId(databaseId)) {
    return NextResponse.json({ message: 'Bookings can only be added to the configured Notion database.' }, { status: 403 });
  }

  const authorization = process.env.NOTION_TOKEN
    ? `Bearer ${process.env.NOTION_TOKEN}`
    : request.headers.get('authorization');
  if (!authorization) {
    return NextResponse.json({ message: 'No Notion token is configured.' }, { status: 401 });
  }

  const notionHeaders = {
    Authorization: authorization,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };
  const schemaResponse = await fetch(`https://api.notion.com/v1/databases/${databaseId}`, {
    headers: notionHeaders,
  });
  const database = await readNotionResponse(schemaResponse);
  if (!database) {
    return NextResponse.json({ message: 'Notion returned an invalid database response.' }, { status: 502 });
  }
  if (!schemaResponse.ok) {
    return NextResponse.json(database, { status: schemaResponse.status });
  }

  let properties;
  try {
    properties = buildBookingPageProperties(database.properties, {}, booking, today);
  } catch (error) {
    return NextResponse.json({ message: error.message }, { status: 400 });
  }

  const notionResponse = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: notionHeaders,
    body: JSON.stringify({
      parent: { database_id: databaseId },
      properties,
    }),
  });

  const data = await readNotionResponse(notionResponse);
  if (!data) {
    return NextResponse.json({ message: 'Notion returned an invalid page response.' }, { status: 502 });
  }

  return NextResponse.json(data, { status: notionResponse.status });
}
