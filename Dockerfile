# Use the official Node.js image
FROM node:22-bullseye

# Install Playwright dependencies (required for PDF export)
RUN npx playwright install-deps chromium

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm install

# Install Playwright browser
RUN npx playwright install chromium

# Copy the rest of the application
COPY . .

# Build the frontend
RUN npm run build

# Expose the port
EXPOSE 3000

# Set environment variables
ENV NODE_ENV=production
ENV PORT=3000

# Start the application
CMD ["npm", "run", "dev"]
