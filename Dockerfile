FROM node:22-bookworm
ENV NEXT_TELEMETRY_DISABLED=1 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi && npx playwright install --with-deps chromium && chmod -R a+rX /ms-playwright
COPY . .
RUN npm run build && chown -R node:node /app
USER node
ENV NODE_ENV=production HOSTNAME=0.0.0.0
EXPOSE 3000
CMD ["./node_modules/.bin/next","start","-H","0.0.0.0"]
