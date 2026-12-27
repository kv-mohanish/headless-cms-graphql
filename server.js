const express = require('express');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const cors = require('cors');
const http = require('http');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

// Load environment variables
dotenv.config();

// Load GraphQL Schema and Resolvers
const typeDefs = require('./graphql/typeDefs');
const resolvers = require('./graphql/resolvers');
const context = require('./graphql/context');

async function startServer() {
    const app = express();
    const httpServer = http.createServer(app);

    // Apollo Server setup
    const server = new ApolloServer({
        typeDefs,
        resolvers,
    });

    await server.start();

    // Middleware
    app.use(cors());
    app.use(express.json({limit: "3mb"}));
    app.use('/graphql', expressMiddleware(server, { context }));

    // Connect before accepting requests.
    if (!process.env.MONGODB_URI || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
        throw new Error('Set MONGODB_URI and a JWT_SECRET of at least 32 characters.');
    }
    await mongoose.connect(process.env.MONGODB_URI, {serverSelectionTimeoutMS: 5000});

    // Default route
    app.get('/', (req, res) => {
        res.send('Headless CMS GraphQL API is running!');
    });

    const PORT = process.env.PORT || 4000;

    // Start listening
    await new Promise((resolve) => httpServer.listen({ port: PORT }, resolve));
    console.log(`🚀 Server ready at http://localhost:${PORT}/graphql`);
}

if (require.main === module) startServer().catch(() => {
    console.error("Startup failed. Verify MongoDB and environment configuration.");
    process.exitCode = 1;
});
module.exports = { startServer };

