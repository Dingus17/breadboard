# Check the code first. If a test fails there is no image.
FROM docker.io/library/node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS check
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY tsconfig.json ./
COPY src src
COPY tests tests
RUN npm run check && touch /checked

# What runs: Node, and nothing else. No shell, no npm, not root.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
WORKDIR /app
COPY --from=check /checked /app/package.json ./
COPY licences licences
COPY src src
ENV NODE_ENV=production
EXPOSE 8080
CMD ["--disable-warning=ExperimentalWarning", "src/main.ts"]
