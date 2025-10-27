// Initialize admin user edge function - Fixed for Deno runtime
// Import bcrypt for Deno
import { hash } from "https://deno.land/x/bcrypt@v0.4.1/mod.ts";

module.exports = async function(request) {
  // CORS headers
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };

  // Handle OPTIONS
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // Create client with admin privileges
  const client = createClient({ 
    baseUrl: Deno.env.get('BACKEND_INTERNAL_URL') || 'http://insforge:7130'
  });

  try {
    // Check if admin user already exists
    const { data: existingUsers, error: checkError } = await client.database
      .from('users')
      .select('*')
      .eq('email', 'admin@mmfs.com');

    if (checkError) {
      return new Response(
        JSON.stringify({ error: 'Failed to check for existing admin user' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // If admin already exists, return success
    if (existingUsers && existingUsers.length > 0) {
      return new Response(
        JSON.stringify({ message: 'Admin user already exists', user: existingUsers[0] }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Generate password hash for the admin user
    const hashedPassword = await hash('P@ssword61157');

    // Create the admin user
    const { data: newUser, error: createError } = await client.database
      .from('users')
      .insert([{
        nickname: 'Administrator',
        email: 'admin@mmfs.com',
        password_hash: hashedPassword,
        role: 'admin'
      }])
      .select()
      .single();

    if (createError) {
      return new Response(
        JSON.stringify({ error: 'Failed to create admin user', details: createError }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Log the admin user creation
    await client.database
      .from('audit_log')
      .insert([{
        user_id: newUser.id,
        action: 'system_init',
        details: { message: 'Initial admin user created' }
      }]);

    return new Response(
      JSON.stringify({ message: 'Admin user created successfully', user: newUser }),
      { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message || 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
};