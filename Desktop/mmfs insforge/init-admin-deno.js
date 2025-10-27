// Simple init-admin function for Deno runtime - no external dependencies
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

  try {
    // Create client with the edge function token
    const client = createClient({ 
      baseUrl: Deno.env.get('BACKEND_INTERNAL_URL') || 'http://insforge:7130'
    });

    // Check if admin user already exists
    const { data: existingUsers, error: checkError } = await client.database
      .from('users')
      .select('*')
      .eq('email', 'admin@mmfs.com');

    if (checkError) {
      console.error('Error checking for existing admin:', checkError);
    }

    if (existingUsers && existingUsers.length > 0) {
      return new Response(
        JSON.stringify({ 
          message: 'Admin user already exists',
          user: {
            id: existingUsers[0].id,
            email: existingUsers[0].email,
            role: existingUsers[0].role
          }
        }),
        { 
          status: 200, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Simple password hash using built-in crypto (not secure for production, but works for testing)
    const password = 'P@ssword61157';
    const encoder = new TextEncoder();
    const data = encoder.encode(password + 'salt123'); // Simple salt
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashedPassword = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

    // Generate a UUID for the user
    const userId = crypto.randomUUID();

    // Create admin user
    const { data: newUser, error: insertError } = await client.database
      .from('users')
      .insert([{
        id: userId,
        username: 'admin',
        email: 'admin@mmfs.com',
        password_hash: hashedPassword,
        role: 'admin',
        nickname: 'System Administrator',
        is_active: true,
        must_change_password: false
      }])
      .select()
      .single();

    if (insertError) {
      console.error('Error creating admin user:', insertError);
      return new Response(
        JSON.stringify({ error: 'Failed to create admin user', details: insertError.message }),
        { 
          status: 500, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Log the admin creation
    await client.database
      .from('audit_log')
      .insert([{
        user_id: newUser.id,
        action: 'admin_created',
        details: { 
          email: 'admin@mmfs.com',
          timestamp: new Date().toISOString() 
        }
      }]);

    return new Response(
      JSON.stringify({ 
        message: 'Admin user created successfully',
        user: {
          id: newUser.id,
          username: newUser.username,
          email: newUser.email,
          role: newUser.role
        }
      }),
      { 
        status: 201, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );

  } catch (error) {
    console.error('Error in init-admin function:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: error.message }),
      { 
        status: 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
}