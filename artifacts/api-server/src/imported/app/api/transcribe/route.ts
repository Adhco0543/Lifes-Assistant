const NextResponse = Response;
import { verifyFirebaseRequest } from "../../../lib/serverAuth";
import { reportIntegrationFailure } from "../../../lib/integrationDiagnostics";
import { TRANSCRIPTION_AUDIO_FIELD } from "../../../lib/transcriptionContracts";
import { openai } from "../../../../lib/ai";
import { transcriptionFile } from "../../../../lib/audio";
import { recordAiUsage } from "../../../../lib/usage";

/**
 * POST /api/transcribe
 * Transcribe audio using OpenAI Whisper API
 * 
 * Request body: FormData with audio blob
 * Response: { text: string, confidence: number, duration: number }
 */
export async function POST(request: Request) {
  try {
    if (!(await verifyFirebaseRequest(request))) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const formData = await request.formData();
    const audioFile = formData.get(TRANSCRIPTION_AUDIO_FIELD);

    if (!(audioFile instanceof File)) {
      return NextResponse.json(
        { error: "No audio file provided" },
        { status: 400 }
      );
    }

    if (audioFile.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "Audio file exceeds the 25 MiB limit." }, { status: 413 });
    }

    if (audioFile.type && !audioFile.type.startsWith("audio/") && !audioFile.type.startsWith("video/")) {
      return NextResponse.json({ error: "Unsupported audio format." }, { status: 400 });
    }

    const result = await openai.audio.transcriptions.create({
      file: await transcriptionFile(audioFile),
      model: process.env.TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe",
      response_format: "json",
    });
    await recordAiUsage((result as unknown as { usage?: { input_tokens?: number; output_tokens?: number } }).usage, process.env.TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe");

    // Estimate confidence based on text length and content
    const confidence = estimateConfidence(result.text);

    return NextResponse.json({
      text: result.text,
      confidence,
      duration: audioFile.size / (16000 * 2 / 8), // Rough estimate
    });
  } catch (error) {
    reportIntegrationFailure("openai", "request");
    return NextResponse.json(
      { error: "Transcription is temporarily unavailable. Your recording was not submitted as a message. Please retry." },
      { status: 503 }
    );
  }
}

/**
 * Estimate transcription confidence (0-100)
 * Higher confidence for longer, more coherent text
 */
function estimateConfidence(text: string): number {
  if (!text || text.length === 0) return 0;
  
  // Base confidence on length
  let confidence = Math.min(100, Math.max(30, (text.length / 50) * 100));
  
  // Boost for proper capitalization
  if (text[0] === text[0].toUpperCase()) confidence += 5;
  
  // Boost for punctuation
  if (text.includes(".") || text.includes("?") || text.includes("!")) {
    confidence += 10;
  }
  
  // Reduce for all caps (usually a sign of poor recognition)
  if (text === text.toUpperCase() && text.length > 5) {
    confidence -= 15;
  }
  
  return Math.min(100, confidence);
}
