# Estágio 1: Dependências
FROM node:22-alpine AS deps

RUN apk add --no-cache libc6-compat python3 make g++

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci --include=optional

# Estágio 2: Builder
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Desativar telemetria do Next.js durante o build
ENV NEXT_TELEMETRY_DISABLED=1

# Variáveis de Build - Necessárias para o Next.js embutir no bundle do cliente
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SITE_URL
ARG SUPABASE_URL
ARG SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_LANDING_PAGE_TOKEN
ARG HUGINFLOW_ENV
ARG HUGINFLOW_SUPABASE_PROJECT_REF
ARG NEXT_PUBLIC_HUGINFLOW_ENV
ARG NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
ENV SUPABASE_URL=$SUPABASE_URL
ENV SUPABASE_ANON_KEY=$SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_LANDING_PAGE_TOKEN=$NEXT_PUBLIC_LANDING_PAGE_TOKEN
ENV HUGINFLOW_ENV=$HUGINFLOW_ENV
ENV HUGINFLOW_SUPABASE_PROJECT_REF=$HUGINFLOW_SUPABASE_PROJECT_REF
ENV NEXT_PUBLIC_HUGINFLOW_ENV=$NEXT_PUBLIC_HUGINFLOW_ENV
ENV NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF=$NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF

RUN npm run build

# Estágio 3: Runner
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public

# Setar a permissão correta para o cache do Next.js
RUN mkdir .next
RUN chown nextjs:nodejs .next

# Copiar o output standalone (mais leve)
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/src/lib/supabase/build-stamp.json ./huginflow-build-stamp.json

# Manuais HTML (lidos em runtime por /api/ajuda/* — fora do bundle traced)
COPY --from=builder --chown=nextjs:nodejs /app/docs/manuais ./docs/manuais
COPY --from=builder --chown=nextjs:nodejs /app/docs/manual ./docs/manual

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
