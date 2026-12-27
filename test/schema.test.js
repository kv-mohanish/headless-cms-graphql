const {test} = require('node:test');
const assert = require('node:assert/strict');
const {ApolloServer} = require('@apollo/server');
const typeDefs = require('../graphql/typeDefs');
const resolvers = require('../graphql/resolvers');
test('schema compiles and protected resolvers reject anonymous writes',async()=>{
 const server=new ApolloServer({typeDefs,resolvers});
 await server.start();
 try {
 const result=await server.executeOperation({query:'mutation { createContentType(name:"News", fields:"[]") { id } }'},{contextValue:{user:null}});
 assert.equal(result.body.singleResult.errors[0].extensions.code,'UNAUTHENTICATED');
 const viewer=await server.executeOperation({query:'{ getUsers { id } }'},{contextValue:{user:{role:'viewer'}}});
 assert.equal(viewer.body.singleResult.errors[0].extensions.code,'FORBIDDEN');
 }finally{await server.stop();}
});
