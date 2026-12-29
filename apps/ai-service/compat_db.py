import json
import logging
import threading
import urllib.parse

from psycopg2 import pool
from psycopg2 import sql as pg_sql
from psycopg2.extras import RealDictCursor

logger = logging.getLogger("ai-service.compat_db")

_ALLOWED_OPS = {"=", "!=", ">", ">=", "<", "<="}
_pools: dict[str, pool.ThreadedConnectionPool] = {}
_pool_lock = threading.Lock()


def parse_dsn(dsn_str: str) -> dict:
    if not dsn_str.startswith("postgresql://") and not dsn_str.startswith("postgres://"):
        return {"dsn": dsn_str}

    parsed = urllib.parse.urlsplit(dsn_str)
    if not parsed.hostname:
        return {"dsn": dsn_str}

    query_params = urllib.parse.parse_qs(parsed.query)
    sslmode = query_params.get("sslmode", ["prefer"])[0]
    dbname = parsed.path.lstrip("/") or "postgres"

    return {
        "user": urllib.parse.unquote(parsed.username or ""),
        "password": urllib.parse.unquote(parsed.password or ""),
        "host": parsed.hostname,
        "port": str(parsed.port or 5432),
        "database": dbname,
        "sslmode": sslmode,
    }


def _get_pool(dsn: str) -> pool.ThreadedConnectionPool:
    with _pool_lock:
        existing = _pools.get(dsn)
        if existing is None or existing.closed:
            parsed = parse_dsn(dsn)
            common_kwargs = {
                "connect_timeout": 5,
                "options": "-c statement_timeout=5000",
            }
            if "dsn" in parsed:
                existing = pool.ThreadedConnectionPool(1, 8, dsn=parsed["dsn"], **common_kwargs)
            else:
                existing = pool.ThreadedConnectionPool(
                    1,
                    8,
                    user=parsed["user"],
                    password=parsed["password"],
                    host=parsed["host"],
                    port=parsed["port"],
                    database=parsed["database"],
                    sslmode=parsed["sslmode"],
                    **common_kwargs,
                )
            _pools[dsn] = existing
        return existing


class PostgresCompatResult:
    def __init__(self, data):
        self.data = data


class PostgresTableQueryBuilder:
    def __init__(self, dsn: str, table_name: str):
        self.dsn = dsn
        self.table_name = table_name
        self.select_cols = "*"
        self.filters: list[tuple[str, str, object]] = []
        self.order_col: str | None = None
        self.order_desc = False
        self.limit_val: int | None = None
        self.insert_data = None
        self.action = "select"

    def select(self, cols_str: str):
        self.select_cols = cols_str
        self.action = "select"
        return self

    def eq(self, col: str, val):
        self.filters.append((col, "=", val))
        return self

    def gte(self, col: str, val):
        self.filters.append((col, ">=", val))
        return self

    def order(self, col: str, desc: bool = False):
        self.order_col = col
        self.order_desc = bool(desc)
        return self

    @property
    def order_by(self) -> str:
        if not self.order_col:
            return ""
        direction = "DESC" if self.order_desc else "ASC"
        return f"{self.order_col} {direction}"

    def limit(self, limit_num: int):
        self.limit_val = int(limit_num)
        return self

    def insert(self, data):
        self.insert_data = data
        self.action = "insert"
        return self

    def _serialize_val(self, val):
        if isinstance(val, (list, dict)):
            return json.dumps(val)
        return val

    def execute(self):
        conn_pool = _get_pool(self.dsn)
        conn = conn_pool.getconn()
        cursor = conn.cursor(cursor_factory=RealDictCursor)
        try:
            if self.action == "insert":
                data = self.insert_data
                rows_to_insert = data if isinstance(data, list) else [data]
                if not rows_to_insert:
                    return PostgresCompatResult([])

                inserted_rows = []
                for row in rows_to_insert:
                    cols = list(row.keys())
                    vals = [self._serialize_val(row[k]) for k in cols]
                    query = pg_sql.SQL("INSERT INTO {} ({}) VALUES ({}) RETURNING *").format(
                        pg_sql.Identifier(self.table_name),
                        pg_sql.SQL(", ").join(pg_sql.Identifier(c) for c in cols),
                        pg_sql.SQL(", ").join(pg_sql.Placeholder() for _ in cols),
                    )
                    cursor.execute(query, vals)
                    res = cursor.fetchone()
                    if res:
                        inserted_rows.append(dict(res))
                conn.commit()
                return PostgresCompatResult(inserted_rows)

            if self.select_cols.strip() == "*":
                cols_sql = pg_sql.SQL("*")
            else:
                cols_sql = pg_sql.SQL(", ").join(
                    pg_sql.Identifier(c.strip().strip('"')) for c in self.select_cols.split(",") if c.strip()
                )

            query = pg_sql.SQL("SELECT {} FROM {}").format(
                cols_sql,
                pg_sql.Identifier(self.table_name),
            )
            params: list[object] = []

            if self.filters:
                clauses = []
                for col, op, val in self.filters:
                    if op not in _ALLOWED_OPS:
                        raise ValueError(f"Unsupported operator: {op}")
                    clauses.append(
                        pg_sql.SQL("{} {} %s").format(
                            pg_sql.Identifier(col),
                            pg_sql.SQL(op),
                        )
                    )
                    params.append(val)
                query += pg_sql.SQL(" WHERE ") + pg_sql.SQL(" AND ").join(clauses)

            if self.order_col:
                direction = pg_sql.SQL("DESC") if self.order_desc else pg_sql.SQL("ASC")
                query += pg_sql.SQL(" ORDER BY {} {}").format(
                    pg_sql.Identifier(self.order_col),
                    direction,
                )

            if self.limit_val is not None:
                query += pg_sql.SQL(" LIMIT %s")
                params.append(self.limit_val)

            cursor.execute(query, params)
            rows = cursor.fetchall()
            return PostgresCompatResult([dict(r) for r in rows])
        except Exception as e:
            try:
                conn.rollback()
            except Exception:
                pass
            logger.error(f"PostgresCompatQuery error on {self.table_name} ({self.action}): {e}")
            raise
        finally:
            cursor.close()
            try:
                conn_pool.putconn(conn, close=bool(conn.closed))
            except Exception:
                pass


class PostgresSupabaseCompatClient:
    def __init__(self, dsn: str):
        self.dsn = dsn

    def table(self, name: str):
        return PostgresTableQueryBuilder(self.dsn, name)
