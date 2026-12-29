import { NextResponse } from 'next/server';
import { DEFAULT_NOTION_DB_ID } from '@/lib/notion.mjs';

export async function GET() {
  return NextResponse.json({
    hasEnvToken: !!process.env.NOTION_TOKEN,
    dbId: process.env.NOTION_DB_ID || DEFAULT_NOTION_DB_ID
  });
}
