using FirebaseAdmin;
using MediFlow.Api;
using Google.Apis.Auth.OAuth2;
using MediFlow.Api.Auth;
using MediFlow.Api.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using System.Data;
using System.Globalization;
using System.Security.Claims;

var builder = WebApplication.CreateBuilder(args);
if (!builder.Environment.IsDevelopment()
    && !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("FIREBASE_AUTH_EMULATOR_HOST")))
    throw new InvalidOperationException("Firebase Auth Emulator is only supported in Development.");

builder.Services.AddDbContext<MediFlowDbContext>(options =>
    options.UseNpgsql(builder.Configuration.GetConnectionString("MediFlow")));

builder.Services.AddSingleton(_ => FirebaseApp.Create(new AppOptions
{
    ProjectId = builder.Configuration["Firebase:ProjectId"],
    Credential = GoogleCredential.GetApplicationDefault()
}));

builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
    policy.WithOrigins(builder.Configuration["Frontend:Origin"]!)
        .WithMethods("GET", "POST", "PUT")
        .WithHeaders("Authorization", "Idempotency-Key", "Content-Type")
        .WithExposedHeaders("X-Opd-Date")));

builder.Services.AddAuthentication(FirebaseBearerHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, FirebaseBearerHandler>(
        FirebaseBearerHandler.SchemeName, _ => { });

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("AppUser", policy => policy.RequireAuthenticatedUser()
        .RequireClaim(FirebaseBearerHandler.AppUserIdClaim))
    .AddPolicy("Patient", policy => policy.RequireRole("Patient"))
    .AddPolicy("OpdStaff", policy => policy.RequireRole("OpdStaff"))
    .AddPolicy("Reception", policy => policy.RequireRole("Reception"))
    .AddPolicy("Doctor", policy => policy.RequireRole("Doctor"))
    .AddPolicy("LabStaff", policy => policy.RequireRole("LabStaff"))
    .AddPolicy("OpdAdmin", policy => policy.RequireRole("OpdAdmin"));
builder.Services.AddSignalR();
builder.Services.AddHostedService<OpdNotificationWorker>();
var fallbackMinutes = builder.Configuration.GetValue("OpdEta:FallbackMinutes", 12d);
if (!double.IsFinite(fallbackMinutes) || fallbackMinutes is < 1 or > 180)
    throw new InvalidOperationException("OpdEta:FallbackMinutes must be between 1 and 180.");
builder.Services.AddSingleton(new OpdEta(fallbackMinutes));
builder.Services.AddSingleton(services =>
{
    var model = new EtaPredictor(builder.Configuration["OpdEta:ModelDirectory"],
        builder.Configuration.GetValue("OpdEta:ModelEnabled", false),
        builder.Environment.IsDevelopment() && builder.Configuration.GetValue("OpdEta:AllowSyntheticModel", false));
    services.GetRequiredService<ILogger<EtaPredictor>>().LogInformation("OPD ETA model state {State}", model.State);
    return model;
});
builder.Services.AddHttpClient("opd-faq", client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<IFaqProvider>(services =>
    string.IsNullOrWhiteSpace(builder.Configuration["OpdFaq:ApiKey"])
        ? new DemoFaqProvider()
        : new HttpFaqProvider(services.GetRequiredService<IHttpClientFactory>(), builder.Configuration));

var app = builder.Build();

app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api") || context.Request.Path.StartsWithSegments("/hubs"))
    {
        context.Response.Headers["Cache-Control"] = "private, no-store";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    }
    await next();
});
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapGet("/api/opd/display", DoctorEndpoints.Snapshot);
app.MapGet("/api/opd/display/counts", async (MediFlowDbContext db, CancellationToken ct) =>
{
    var day = OpdBooking.Today();
    var counts = await db.OpdBookings.AsNoTracking().Where(b => b.OpdDate == day)
        .GroupBy(b => b.Status).Select(g => new { Status = g.Key, Total = g.Count() })
        .ToDictionaryAsync(row => row.Status, row => row.Total, ct);
    return Results.Ok(new {
        booked = counts.GetValueOrDefault(OpdBooking.Booked),
        waiting = counts.GetValueOrDefault(OpdBooking.Waiting),
        active = counts.GetValueOrDefault(OpdBooking.Called) + counts.GetValueOrDefault(OpdBooking.InConsultation),
        completed = counts.GetValueOrDefault(OpdBooking.Completed)
    });
});
app.MapHub<OpdDisplayHub>("/hubs/opd");

// A verified Firebase identity can create only its own patient record.
app.MapPost("/api/patients/register", async Task<IResult> (ClaimsPrincipal user,
    MediFlowDbContext db, CancellationToken ct) =>
{
    var uid = user.FindFirstValue(ClaimTypes.NameIdentifier);
    if (string.IsNullOrWhiteSpace(uid) || !user.HasClaim("suwa_verified_email", "true"))
        return Results.Forbid();

    await db.Database.ExecuteSqlInterpolatedAsync(
        $"INSERT INTO app_users (firebase_uid, role) VALUES ({uid}, 'Patient') ON CONFLICT (firebase_uid) DO NOTHING", ct);
    var account = await db.AppUsers.AsNoTracking().SingleAsync(row => row.FirebaseUid == uid, ct);
    if (account.Role != "Patient") return Results.Conflict();
    return Results.Ok(new { id = account.Id, firebaseUid = uid, role = account.Role });
}).RequireAuthorization();

var api = app.MapGroup("/api").RequireAuthorization("AppUser");
api.MapDoctor(ReadIdempotencyKey);
api.MapClinical();
api.MapOpdAdministration();
api.MapAssistant();

api.MapGet("/me", (ClaimsPrincipal user) => Results.Ok(new
{
    id = int.Parse(user.FindFirstValue(FirebaseBearerHandler.AppUserIdClaim)!),
    firebaseUid = user.FindFirstValue(ClaimTypes.NameIdentifier),
    role = user.FindFirstValue(ClaimTypes.Role)
}));

var bookings = api.MapGroup("/opd/bookings").RequireAuthorization("Patient");
api.MapReception(bookings, ReadIdempotencyKey);
bookings.MapEta();

bookings.MapGet("", async (
    HttpRequest request, HttpResponse response, ClaimsPrincipal user,
    MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    var patientId = int.Parse(user.FindFirstValue(FirebaseBearerHandler.AppUserIdClaim)!);
    var today = OpdBooking.Today();

    if (!TryReadOpdDate(request, today, out var opdDate))
        return InvalidOpdDate();

    response.Headers.CacheControl = "no-store";

    var items = await OpdBooking.OwnBookings(db, patientId, opdDate, today).ToListAsync(cancellationToken);

    var responseDate = opdDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    response.Headers["X-Opd-Date"] = responseDate;

    return Results.Ok(new
    {
        opdDate = responseDate,
        items
    });
});

bookings.MapPost("", async (
    HttpRequest request, ClaimsPrincipal user,
    MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    var key = ReadIdempotencyKey(request);
    if (key is null)
        return InvalidIdempotencyKey();

    var patientId = int.Parse(user.FindFirstValue(FirebaseBearerHandler.AppUserIdClaim)!);
    var booking = await OpdBooking.CreateOrReplayAsync(db, patientId, key, cancellationToken);

    return Results.Ok(new { booking.Id, booking.OpdDate, booking.TokenNumber });
});

bookings.MapPost("/{bookingId:long}/cancel", async (
    long bookingId, ClaimsPrincipal user,
    MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    var patientId = int.Parse(user.FindFirstValue(FirebaseBearerHandler.AppUserIdClaim)!);

    await using var transaction = await db.Database.BeginTransactionAsync(
        IsolationLevel.ReadCommitted, cancellationToken);
    await OpdBooking.LockQueueAsync(db, cancellationToken);

    var today = OpdBooking.Today();
    var booking = await db.OpdBookings.SingleOrDefaultAsync(
        item => item.Id == bookingId && item.PatientId == patientId && item.OpdDate == today,
        cancellationToken);

    if (booking is null)
        return Results.NotFound(new { error = "Booking was not found in today's bookings." });

    if (booking.Status is not (OpdBooking.Booked or OpdBooking.Waiting or OpdBooking.Cancelled))
        return Results.Conflict(new { error = "Only booked or waiting tokens can be cancelled." });

    if (booking.Status is OpdBooking.Waiting or OpdBooking.Booked)
    {
        booking.Status = OpdBooking.Cancelled;
        await db.SaveChangesAsync(cancellationToken);
    }

    await transaction.CommitAsync(cancellationToken);

    return Results.Ok(new
    {
        booking.Id,
        booking.OpdDate,
        booking.TokenNumber,
        booking.Status,
        booking.CalledAt,
        booking.CompletedAt
    });
});

var queue = api.MapGroup("/opd/queue").RequireAuthorization("OpdStaff");

api.MapGet("/opd/workspace-queue", async (ClaimsPrincipal user, MediFlowDbContext db, CancellationToken ct) =>
{
    var today = OpdBooking.Today();
    var isDoctor = user.IsInRole("Doctor");
    if (isDoctor)
    {
        var actor = ReceptionEndpoints.UserId(user);
        if (!await db.Set<OpdAssignment>().AnyAsync(item => item.DoctorId == actor && item.OpdDate == today && item.Room.Active, ct))
            return Results.Forbid();
    }

    var rows = isDoctor ? OpdBooking.WaitingQueue(db, today) : db.OpdBookings
        .Where(item => item.OpdDate == today && (item.Status == OpdBooking.Booked || item.Status == OpdBooking.Waiting
            || item.Status == OpdBooking.Called || item.Status == OpdBooking.InConsultation))
        .OrderBy(item => item.QueueEnteredAt).ThenBy(item => item.TokenNumber);

    return Results.Ok(await rows.AsNoTracking()
        .Select(item => new { item.TokenNumber, item.Status, channel = item.IssuedById == null ? "Online" : "Walk-in" })
        .ToListAsync(ct));
}).RequireAuthorization(policy => policy.RequireRole("Reception", "Doctor"));

queue.MapGet("", async (
    HttpRequest request, HttpResponse response,
    MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    response.Headers.CacheControl = "no-store";

    var today = OpdBooking.Today();
    if (!TryReadOpdDate(request, today, out var date))
        return InvalidOpdDate();

    var items = await db.OpdBookings.AsNoTracking()
        .Where(booking => booking.OpdDate == date)
        .OrderBy(booking => booking.TokenNumber)
        .Select(booking => new
        {
            booking.Id,
            booking.TokenNumber,
            booking.Status,
            booking.RoomId,
            booking.CalledAt,
            booking.CompletedAt
        })
        .ToListAsync(cancellationToken);

    response.Headers["X-Opd-Date"] = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    return Results.Ok(items);
});

queue.MapPost("/call-next", async (
    HttpRequest request, ClaimsPrincipal user,
    MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    var key = ReadIdempotencyKey(request);
    if (key is null)
        return InvalidIdempotencyKey();

    var staffId = int.Parse(user.FindFirstValue(FirebaseBearerHandler.AppUserIdClaim)!);
    var booking = await OpdCallAction.CallNextAsync(db, staffId, key, cancellationToken);

    return Results.Ok(new
    {
        empty = booking is null,
        token = booking is null ? null : new
        {
            booking.TokenNumber,
            Status = OpdBooking.Called,
            booking.CalledAt,
            booking.OpdDate
        }
    });
});

queue.MapPost("/{bookingId:long}/complete", async (
    long bookingId, MediFlowDbContext db, CancellationToken cancellationToken) =>
{
    var today = OpdBooking.Today();
    var target = db.OpdBookings
        .Where(booking => booking.Id == bookingId && booking.OpdDate == today);

    await target.Where(booking => booking.Status == OpdBooking.Called && booking.RoomId == null)
        .ExecuteUpdateAsync(setters => setters
            .SetProperty(booking => booking.Status, OpdBooking.Completed)
            .SetProperty(booking => booking.CompletedAt, DateTimeOffset.UtcNow),
            cancellationToken);

    var result = await target.AsNoTracking()
        .Select(booking => new
        {
            booking.Id,
            booking.TokenNumber,
            booking.Status,
            booking.RoomId,
            booking.CalledAt,
            booking.CompletedAt
        })
        .SingleOrDefaultAsync(cancellationToken);

    if (result is null)
        return Results.NotFound(new { error = "Booking was not found in today's queue." });

    if (result.Status != OpdBooking.Completed)
        return Results.Conflict(new { error = "Call this token before completing it." });

    return Results.Ok(result);
});

app.Run();

static bool TryReadOpdDate(HttpRequest request, DateOnly today, out DateOnly date)
{
    date = today;

    return !request.Query.TryGetValue("date", out var dates)
        || (dates.Count == 1
            && DateOnly.TryParseExact(dates[0], "yyyy-MM-dd",
                CultureInfo.InvariantCulture, DateTimeStyles.None, out date)
            && date <= today);
}

static IResult InvalidOpdDate() =>
    Results.BadRequest(new
    {
        error = "Use an OPD date in YYYY-MM-DD format on or before today."
    });

static string? ReadIdempotencyKey(HttpRequest request)
{
    var keys = request.Headers["Idempotency-Key"];
    var key = keys.Count == 1 ? keys[0]?.Trim() : null;

    return string.IsNullOrEmpty(key)
        || key.Length > 128
        || key.Any(c => c < '!' || c > '~' || c == ',')
        ? null
        : key;
}

static IResult InvalidIdempotencyKey() =>
    Results.BadRequest(new
    {
        error = "Supply one Idempotency-Key of 1–128 visible ASCII characters without commas."
    });
