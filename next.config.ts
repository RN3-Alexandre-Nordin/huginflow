import { rmSync } from "fs";
import { join } from "path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { assertSupabaseEnvironment } from "./src/lib/supabase/guard";
import { COMPILED_BUILD_STAMP_KEY, readBuildStamp, writeBuildStampFile } from "./src/lib/supabase/env";

const nextConfig: NextConfig = {
  output: 'standalone',
  devIndicators: false,

  /**
   * allowedDevOrigins / allowedOrigins:
   * Hostname a partir de NEXT_PUBLIC_APP_URL (túnel local ou host do app).
   * Cutover huginflow.com na P6 — não altera hosts de produção aqui.
   */
  allowedDevOrigins: [
    new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").hostname,
  ],
  // Manuais HTML + assets de captura (prints/vídeos)
  outputFileTracingIncludes: {
    '/api/ajuda/manual': ['./docs/manuais/manual-administrador.html'],
    '/api/ajuda/manual-estoque': ['./docs/manuais/manual-estoque.html'],
    '/api/ajuda/treinamento-operadores': ['./docs/manuais/treinamento-operadores.html'],
    '/api/ajuda/img/*': ['./docs/manual/img/**/*'],
  },
  experimental: {
    serverActions: {
      // Anexos omni/kanban até 5 MB (+ overhead multipart)
      bodySizeLimit: '6mb',
      allowedOrigins: [
        new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").hostname,
        "localhost:3000",
        "127.0.0.1:3000",
      ]
    },
  },

  /**
   * Redirecionamentos legados de /dashboard para /cockpit
   */
  async redirects() {
    return [
      {
        source: '/dashboard/:path*',
        destination: '/cockpit/:path*',
        permanent: true,
      },
    ];
  },
};

export default function huginflowNextConfig(phase: string): NextConfig {
  if (
    phase === PHASE_PRODUCTION_BUILD ||
    phase === PHASE_PRODUCTION_SERVER ||
    phase === PHASE_DEVELOPMENT_SERVER
  ) {
    const isBuild = phase === PHASE_PRODUCTION_BUILD
    const validated = assertSupabaseEnvironment(process.env, {
      context: isBuild ? "build" : "server",
      checkBuildStamp: phase === PHASE_PRODUCTION_SERVER,
      buildStamp: phase === PHASE_PRODUCTION_SERVER ? readBuildStamp() : null,
    })
    if (isBuild) {
      writeBuildStampFile(validated)
      if (!process.env.HUGINFLOW_NEXT_OUTPUT_CLEARED) {
        try {
          rmSync(join(process.cwd(), ".next"), { recursive: true, force: true })
        } catch {
          throw new Error(
            "[supabase-env] Não foi possível invalidar a build anterior (.next). A compilação foi interrompida para não reutilizar um artefato com outra identificação.",
          )
        }
        process.env.HUGINFLOW_NEXT_OUTPUT_CLEARED = "1"
      }
      return {
        ...nextConfig,
        env: {
          ...nextConfig.env,
          [COMPILED_BUILD_STAMP_KEY]: JSON.stringify({
            appEnv: validated.appEnv,
            projectRef: validated.projectRef,
            version: 1,
          }),
        },
      }
    }
  }
  return nextConfig
}
