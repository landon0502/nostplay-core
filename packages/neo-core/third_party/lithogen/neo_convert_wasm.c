/* Minimal memory-to-memory lithogen wrapper for standalone WASM hosts.
 * Converts MAME Neo Geo romset zip bytes into TerraOnion .neo bytes without
 * any filesystem access. */
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <ctype.h>

#include "lithogen.h"
#include "lithogen_internal.h"

extern nc_zipset *nc_zipset_open_mem(const uint8_t *data, size_t len, char *err);

static uint8_t *g_out = NULL;
static uint32_t g_out_len = 0;
static int g_status = 0;
static char g_error[256];

static void put32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}

static void log_sink(lithogen_log_level level, const char *msg, void *user)
{
    (void)level;
    (void)msg;
    (void)user;
}

static void set_error(const char *msg)
{
    snprintf(g_error, sizeof(g_error), "%s", msg ? msg : "");
}

uint32_t lithogen_wasm_set_count(void)
{
    return (uint32_t)lithogen_game_count();
}

int lithogen_wasm_convert(const uint8_t *zip, size_t zip_len, const char *set_name)
{
    char setname[64];
    const nc_game *g;
    const nc_meta *meta;
    lithogen_options opt;
    lithogen_report rep;
    nc_zipset *zs;
    nc_regions regions;
    int gi;
    size_t i;
    lithogen_status st;
    uint32_t psz, ssz, m_size, ngh, genre, screenshot;
    const uint8_t *m_data;
    const char *name, *manu;
    uint8_t *buf;
    size_t total, pos;

    free(g_out);
    g_out = NULL;
    g_out_len = 0;
    g_status = 0;
    g_error[0] = '\0';

    if (!zip || zip_len == 0) {
        set_error("empty zip data");
        g_status = LITHOGEN_ERR_ZIP;
        return g_status;
    }

    snprintf(setname, sizeof(setname), "%s", set_name ? set_name : "");
    for (i = 0; setname[i]; i++)
        setname[i] = (char)tolower((unsigned char)setname[i]);
    {
        size_t n = strlen(setname);
        if (n > 4 && !strcmp(setname + n - 4, ".zip")) {
            setname[n - 4] = '\0';
        }
    }
    gi = lithogen_find_game(setname);
    if (gi < 0) {
        char msg[256];
        snprintf(msg, sizeof(msg),
                 "unknown Neo Geo romset '%s' (not a supported MAME set name)", setname);
        set_error(msg);
        g_status = LITHOGEN_ERR_UNKNOWN_SET;
        return g_status;
    }
    g = &nc_games[gi];
    if (!nc_recipe_known(g->cart)) {
        set_error("no decrypt recipe for cart type");
        g_status = LITHOGEN_ERR_RECIPE;
        return g_status;
    }

    lithogen_options_init(&opt);
    opt.struct_size = sizeof(opt);
    opt.set_name = setname;
    opt.no_auto_parent = 1;
    opt.log = log_sink;
    memset(&rep, 0, sizeof(rep));

    zs = nc_zipset_open_mem(zip, zip_len, rep.errstr);
    if (!zs) {
        set_error(rep.errstr[0] ? rep.errstr : "cannot open zip");
        g_status = LITHOGEN_ERR_ZIP;
        return g_status;
    }
    st = (lithogen_status)nc_regions_build(g, zs, &regions, &opt, &rep);
    nc_zipset_close(zs);
    if (st != LITHOGEN_OK) {
        nc_regions_free(&regions);
        set_error(rep.errstr);
        g_status = st;
        return g_status;
    }
    st = (lithogen_status)nc_recipe_apply(g->cart, &regions, rep.errstr);
    if (st != LITHOGEN_OK) {
        nc_regions_free(&regions);
        set_error(rep.errstr);
        g_status = st;
        return g_status;
    }
    nc_apply_meta_sizes(g, &regions, &opt);

    meta = nc_meta_find(g->name);
    psz = regions.size[NC_REG_P];
    ssz = regions.size[NC_REG_S];
    if (regions.p_extent && regions.p_extent < psz)
        psz = regions.p_extent;
    if (regions.s_extent && regions.s_extent < ssz)
        ssz = regions.s_extent;
    if (regions.data[NC_REG_MX]) {
        m_data = regions.data[NC_REG_MX];
        m_size = regions.mx_extent ? regions.mx_extent : regions.size[NC_REG_MX];
    } else if (regions.m_window_len &&
               regions.m_window_off + regions.m_window_len <= regions.size[NC_REG_M]) {
        m_data = regions.data[NC_REG_M] + regions.m_window_off;
        m_size = regions.m_window_len;
    } else {
        m_data = regions.data[NC_REG_M];
        m_size = regions.size[NC_REG_M];
        if (regions.m_extent && regions.m_extent < m_size)
            m_size = regions.m_extent;
    }

    ngh = 0;
    if (regions.size[NC_REG_P] >= 0x10a) {
        ngh = (uint32_t)regions.data[NC_REG_P][0x108] |
              ((uint32_t)regions.data[NC_REG_P][0x109] << 8);
    }
    if (meta && meta->ngh && meta->ngh != ngh)
        ngh = meta->ngh;

    genre = meta ? meta->genre : 0;
    screenshot = meta ? meta->screenshot : 0;
    name = (meta && meta->title) ? meta->title : g->fullname;
    manu = (meta && meta->manu) ? meta->manu : g->manufacturer;

    total = 4096u + psz + ssz + m_size + regions.size[NC_REG_V1] +
            regions.size[NC_REG_V2] + regions.size[NC_REG_C];
    buf = (uint8_t *)calloc(1, total);
    if (!buf) {
        nc_regions_free(&regions);
        set_error("out of memory");
        g_status = LITHOGEN_ERR_NOMEM;
        return g_status;
    }
    buf[0] = 'N'; buf[1] = 'E'; buf[2] = 'O'; buf[3] = 0x01;
    put32(buf + 4, psz);
    put32(buf + 8, ssz);
    put32(buf + 12, m_size);
    put32(buf + 16, regions.size[NC_REG_V1]);
    put32(buf + 20, regions.size[NC_REG_V2]);
    put32(buf + 24, regions.size[NC_REG_C]);
    put32(buf + 28, (meta && meta->year > 1978 && meta->year < 2100) ? meta->year : g->year);
    put32(buf + 32, genre);
    put32(buf + 36, screenshot);
    put32(buf + 40, ngh);
    strncpy((char *)buf + 44, name, 33);
    strncpy((char *)buf + 77, manu, 17);

    pos = 4096;
    if (psz) { memcpy(buf + pos, regions.data[NC_REG_P], psz); pos += psz; }
    if (ssz) { memcpy(buf + pos, regions.data[NC_REG_S], ssz); pos += ssz; }
    if (m_size) { memcpy(buf + pos, m_data, m_size); pos += m_size; }
    if (regions.size[NC_REG_V1]) { memcpy(buf + pos, regions.data[NC_REG_V1], regions.size[NC_REG_V1]); pos += regions.size[NC_REG_V1]; }
    if (regions.size[NC_REG_V2]) { memcpy(buf + pos, regions.data[NC_REG_V2], regions.size[NC_REG_V2]); pos += regions.size[NC_REG_V2]; }
    if (regions.size[NC_REG_C]) { memcpy(buf + pos, regions.data[NC_REG_C], regions.size[NC_REG_C]); pos += regions.size[NC_REG_C]; }
    nc_regions_free(&regions);

    if (pos != total) {
        free(buf);
        set_error("internal size mismatch");
        g_status = LITHOGEN_ERR_IO;
        return g_status;
    }
    g_out = buf;
    g_out_len = (uint32_t)total;
    g_status = LITHOGEN_OK;
    return g_status;
}

uint32_t lithogen_wasm_output_ptr(void) { return (uint32_t)(uintptr_t)g_out; }
uint32_t lithogen_wasm_output_len(void) { return g_out_len; }
void lithogen_wasm_output_free(void) { free(g_out); g_out = NULL; g_out_len = 0; }
int lithogen_wasm_status(void) { return g_status; }
const char *lithogen_wasm_error(void) { return g_error; }
