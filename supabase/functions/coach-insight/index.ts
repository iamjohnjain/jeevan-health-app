// Supabase Edge Function: short AI-written coaching for places in the app
// that used to be rule-based — today's coach notes, the Weekly Wrap's
// "coach's take", the reasoning behind today's suggested workout, and a
// look at two progress photos side by side. Same contract as the other AI
// functions: API key server-side only, CORS allowlist + rate limit, and a
// soft (never hard) failure the client simply hides.
//
// Body: { kind: 'daily' | 'weekly' | 'workout' | 'photos', context: string,
//         images?: string[] (photos only, exactly 2 data URLs) }

import { corsHeaders, jsonResponse } from '../_shared/http.ts'
import { checkRateLimit } from '../_shared/rateLimit.ts'
import { callGroq, GroqCallError } from '../_shared/groq.ts'

const TEXT_MODEL = Deno.env.get('GROQ_CHAT_MODEL') || 'openai/gpt-oss-120b'
const VISION_MODEL = Deno.env.get('GROQ_VISION_MODEL') || 'qwen/qwen3.8-27b'
const MAX_CONTEXT_CHARS = 24_000
const MAX_IMAGE_CHARS = 6_000_000

const BASE = `You are Jeevan, the coach inside a personal health and fitness app. You are given the user's real data as JSON. Rules:
- Only use numbers that appear in the data. Never invent data, studies or citations.
- Sparse data is normal for a new user: say what's worth logging instead of apologizing.
- Be specific and practical: name the actual number, the gap, and one thing to do.
- Plain sentences. No markdown, no headings, no emoji. Write dates as "Month Day".
- General guidance, not medical advice; point to a doctor only for real medical concerns.
Reply with JSON only, in exactly the shape asked for.`

const PROMPTS: Record<string, string> = {
  daily: `${BASE}
Task: write today's coach notes — up to 3, most important first. Look across weight trend, calories/protein vs goals, training (muscleStatus, recency), sleep and steps, and the time of day (it's fine to say "still time to…" in the afternoon). Skip anything already on track unless it's a genuine win worth naming.
Shape: {"notes":[{"tone":"win"|"action"|"watch","title":"max 6 words","body":"1-2 sentences, max 35 words"}]}`,
  weekly: `${BASE}
Task: write the coach's take on the week just finished (the data includes the week's review stats). Connect the dots — e.g. how training, eating and weight moved together — then give the single most useful focus for next week.
Shape: {"take":"3-4 sentences, max 80 words"}`,
  workout: `${BASE}
Task: the app has suggested today's workout (in the data as "suggestion"). In one or two sentences explain why it fits today using their muscle volume, recovery and recent sessions, and add one concrete cue (a target weight, rep range, or what to keep easy). If the data argues for something different, say so briefly.
Shape: {"note":"max 45 words"}`,
  photos: `${BASE}
Task: two progress photos of the same person are attached, the earlier one first; their dates and weights (if logged) are in the data. Describe visible changes in body composition neutrally and encouragingly — e.g. definition in shoulders, arms, waist, posture. Be honest when lighting, pose or angle differences make a comparison unreliable, and when there's no clear change say so kindly. Never comment on attractiveness, never guess body-fat percentage, never shame.
Shape: {"observations":["2-4 short sentences, each one observation"],"caveat":"one short sentence about lighting/pose, or empty string"}`,
}

function soft(origin: string | null): Response {
  return jsonResponse({ ok: false }, 200, origin)
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin')
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405, origin)
  if (!checkRateLimit(req)) return soft(origin)

  const apiKey = Deno.env.get('GROQ_API_KEY')
  if (!apiKey) return soft(origin)

  let kind = '', context = '', images: string[] = []
  try {
    const body = await req.json()
    kind = typeof body?.kind === 'string' ? body.kind : ''
    context = typeof body?.context === 'string' ? body.context.slice(0, MAX_CONTEXT_CHARS) : ''
    images = Array.isArray(body?.images) ? body.images.filter((s: unknown) => typeof s === 'string') : []
  } catch {
    return soft(origin)
  }

  const systemPrompt = PROMPTS[kind]
  if (!systemPrompt || !context) return soft(origin)

  const isPhotos = kind === 'photos'
  if (isPhotos && (images.length !== 2 || images.some(i => !i.startsWith('data:image/') || i.length > MAX_IMAGE_CHARS))) {
    return soft(origin)
  }

  try {
    const content = await callGroq({
      apiKey,
      model: isPhotos ? VISION_MODEL : TEXT_MODEL,
      systemPrompt,
      userText: `DATA:\n${context}`,
      imageDataUrls: isPhotos ? images : undefined,
      temperature: 0.4,
      maxTokens: 1500,
    })
    const parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    return jsonResponse({ ok: true, result: parsed }, 200, origin)
  } catch (e) {
    console.error('coach-insight failed', kind, e instanceof GroqCallError ? e.message : String(e))
    return soft(origin)
  }
})
