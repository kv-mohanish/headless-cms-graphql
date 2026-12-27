const { GraphQLError } = require('graphql');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const ContentType = require('../models/ContentType');
const ContentEntry = require('../models/ContentEntry');
const Media = require('../models/Media');
const cloudinary = require('cloudinary').v2;

const error = (message, code='BAD_USER_INPUT') => new GraphQLError(message,{extensions:{code}});
function requireRole(context, roles) {
    if (!context.user) throw error('Authentication required','UNAUTHENTICATED');
    if (!roles.includes(context.user.role)) throw error('Insufficient permissions','FORBIDDEN');
    return context.user;
}
const editor = ctx => requireRole(ctx,['admin','editor']);
const admin = ctx => requireRole(ctx,['admin']);
function parseJSON(input,array=false) {
    try {
        const value = JSON.parse(input);
        if (array ? !Array.isArray(value) : !value || Array.isArray(value) || typeof value !== 'object') throw new Error();
        return value;
    } catch { throw error(array?'Expected a JSON array':'Expected a JSON object'); }
}
const slug = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
function authResult(user) {
    return {...user.toObject(),id:String(user._id),token:jwt.sign({id:user._id},process.env.JWT_SECRET,{expiresIn:'1d'})};
}
async function findOrThrow(model,id) {
    const item = await model.findById(id);
    if (!item) throw error('Record not found','NOT_FOUND');
    return item;
}
const entryFilter = ctx => ['admin','editor'].includes(ctx.user?.role)?{}:{status:'published'};
const entryQuery = query => query.populate('contentType').populate('author');
function cloudConfig() {
    const {CLOUDINARY_CLOUD_NAME: cloud_name,CLOUDINARY_API_KEY: api_key,CLOUDINARY_API_SECRET: api_secret}=process.env;
    if (!cloud_name || !api_key || !api_secret) throw error('Media storage is not configured','SERVICE_UNAVAILABLE');
    cloudinary.config({cloud_name,api_key,api_secret,secure:true});
}
const resolvers = {
    ContentEntry:{
        fields: entry => JSON.stringify(entry.fields instanceof Map?Object.fromEntries(entry.fields):entry.fields),
        createdAt: entry => new Date(entry.createdAt).toISOString(),
        updatedAt: entry => new Date(entry.updatedAt).toISOString()
    },
    Query:{
        getUsers:(_,args,ctx)=>{admin(ctx);return User.find().select('-password');},
        getUser:(_, {id},ctx)=>{admin(ctx);return User.findById(id).select('-password');},
        getContentTypes:()=>ContentType.find(),
        getContentType:(_, {id})=>ContentType.findById(id),
        getContentEntries:(_, {contentTypeId},ctx)=>entryQuery(ContentEntry.find({contentType:contentTypeId,...entryFilter(ctx)})),
        getContentEntry:(_, {id},ctx)=>entryQuery(ContentEntry.findOne({_id:id,...entryFilter(ctx)})),
        getMediaFiles:(_,args,ctx)=>{editor(ctx);return Media.find();}
    },
    Mutation:{
        register:async (_, {username,email,password})=>{
            if (password.length<8) throw error('Password must be at least 8 characters');
            const user=await User.create({username,email,password,role:'viewer'}); return authResult(user);
        },
        login:async (_, {email,password})=>{
            const user=await User.findOne({email:email.trim().toLowerCase()});
            if (!user || !await user.comparePassword(password)) throw error('Invalid credentials','UNAUTHENTICATED');
            return authResult(user);
        },
        createContentType:async (_, {name,fields},ctx)=>{
            admin(ctx); if(!slug(name))throw error('Invalid name');
            return ContentType.create({name,apiIdentifier:slug(name),fields:parseJSON(fields,true)});
        },
        updateContentType:async (_, {id,name,fields},ctx)=>{
            admin(ctx); const item=await findOrThrow(ContentType,id);
            if(name!==undefined&&name!==null){if(!slug(name))throw error('Invalid name');item.name=name;item.apiIdentifier=slug(name);}
            if(fields!=null)item.fields=parseJSON(fields,true);
            return item.save();
        },
        deleteContentType:async (_, {id},ctx)=>{
            admin(ctx); if(await ContentEntry.exists({contentType:id}))throw error('Remove content entries first');
            await findOrThrow(ContentType,id); await ContentType.deleteOne({_id:id}); return 'Deleted';
        },
        createContentEntry:async (_, {contentTypeId,fields,status},ctx)=>{
            const user=editor(ctx); await findOrThrow(ContentType,contentTypeId);
            const entry=await ContentEntry.create({contentType:contentTypeId,author:user._id,fields:parseJSON(fields),status:status||'draft'});
            return entry.populate(['contentType','author']);
        },
        updateContentEntry:async (_, {id,fields,status},ctx)=>{
            const user=editor(ctx);const entry=await findOrThrow(ContentEntry,id);
            if(user.role!=='admin'&&String(entry.author)!==String(user._id))throw error('Insufficient permissions','FORBIDDEN');
            if(fields!=null)entry.fields=parseJSON(fields);
            if(status!=null)entry.status=status;
            await entry.save(); return entry.populate(['contentType','author']);
        },
        deleteContentEntry:async (_, {id},ctx)=>{
            const user=editor(ctx);const entry=await findOrThrow(ContentEntry,id);
            if(user.role!=='admin'&&String(entry.author)!==String(user._id))throw error('Insufficient permissions','FORBIDDEN');
            await entry.deleteOne();return 'Deleted';
        },
        uploadMedia:async (_, {file},ctx)=>{
            const user=editor(ctx);
            if(!/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(file)||file.length>2800000)throw error('Upload a PNG, JPEG or WebP data URI under 2 MB');
            cloudConfig();
            const result=await cloudinary.uploader.upload(file,{resource_type:'image',folder:'headless-cms'});
            try{return await Media.create({url:result.secure_url,public_id:result.public_id,filename:result.original_filename||'image',uploadedBy:user._id});}
            catch(err){await cloudinary.uploader.destroy(result.public_id);throw err;}
        },
        deleteMedia:async (_, {id},ctx)=>{
            const user=editor(ctx);const item=await findOrThrow(Media,id);
            if(user.role!=='admin'&&String(item.uploadedBy)!==String(user._id))throw error('Insufficient permissions','FORBIDDEN');
            cloudConfig(); await cloudinary.uploader.destroy(item.public_id);await item.deleteOne();return 'Deleted';
        }
    }
};
module.exports=resolvers;
