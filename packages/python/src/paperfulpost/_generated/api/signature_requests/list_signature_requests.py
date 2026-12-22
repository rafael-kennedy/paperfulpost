from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.error import Error
from ...models.list_signature_requests_response_200 import ListSignatureRequestsResponse200
from ...models.list_signature_requests_status import ListSignatureRequestsStatus
from ...types import UNSET, Unset
from dateutil.parser import isoparse
from typing import cast
import datetime



def _get_kwargs(
    *,
    limit: int | Unset = 10,
    starting_after: str | Unset = UNSET,
    ending_before: str | Unset = UNSET,
    status: ListSignatureRequestsStatus | Unset = UNSET,
    createdgte: datetime.datetime | Unset = UNSET,
    createdlte: datetime.datetime | Unset = UNSET,
    updatedgte: datetime.datetime | Unset = UNSET,

) -> dict[str, Any]:
    

    

    params: dict[str, Any] = {}

    params["limit"] = limit

    params["starting_after"] = starting_after

    params["ending_before"] = ending_before

    json_status: str | Unset = UNSET
    if not isinstance(status, Unset):
        json_status = status.value

    params["status"] = json_status

    json_createdgte: str | Unset = UNSET
    if not isinstance(createdgte, Unset):
        json_createdgte = createdgte.isoformat()
    params["created[gte]"] = json_createdgte

    json_createdlte: str | Unset = UNSET
    if not isinstance(createdlte, Unset):
        json_createdlte = createdlte.isoformat()
    params["created[lte]"] = json_createdlte

    json_updatedgte: str | Unset = UNSET
    if not isinstance(updatedgte, Unset):
        json_updatedgte = updatedgte.isoformat()
    params["updated[gte]"] = json_updatedgte


    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}


    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/v1/signature_requests",
        "params": params,
    }


    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Error | ListSignatureRequestsResponse200 | None:
    if response.status_code == 200:
        response_200 = ListSignatureRequestsResponse200.from_dict(response.json())



        return response_200

    if 400 <= response.status_code <= 499:
        response_4xx = Error.from_dict(response.json())



        return response_4xx

    if 500 <= response.status_code <= 599:
        response_5xx = Error.from_dict(response.json())



        return response_5xx

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Response[Error | ListSignatureRequestsResponse200]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient | Client,
    limit: int | Unset = 10,
    starting_after: str | Unset = UNSET,
    ending_before: str | Unset = UNSET,
    status: ListSignatureRequestsStatus | Unset = UNSET,
    createdgte: datetime.datetime | Unset = UNSET,
    createdlte: datetime.datetime | Unset = UNSET,
    updatedgte: datetime.datetime | Unset = UNSET,

) -> Response[Error | ListSignatureRequestsResponse200]:
    """ List signature requests

     Newest first. Filter on top-level string metadata with metadata[key]=value.

    Args:
        limit (int | Unset):  Default: 10.
        starting_after (str | Unset):
        ending_before (str | Unset):
        status (ListSignatureRequestsStatus | Unset):
        createdgte (datetime.datetime | Unset):
        createdlte (datetime.datetime | Unset):
        updatedgte (datetime.datetime | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | ListSignatureRequestsResponse200]
     """


    kwargs = _get_kwargs(
        limit=limit,
starting_after=starting_after,
ending_before=ending_before,
status=status,
createdgte=createdgte,
createdlte=createdlte,
updatedgte=updatedgte,

    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)

def sync(
    *,
    client: AuthenticatedClient | Client,
    limit: int | Unset = 10,
    starting_after: str | Unset = UNSET,
    ending_before: str | Unset = UNSET,
    status: ListSignatureRequestsStatus | Unset = UNSET,
    createdgte: datetime.datetime | Unset = UNSET,
    createdlte: datetime.datetime | Unset = UNSET,
    updatedgte: datetime.datetime | Unset = UNSET,

) -> Error | ListSignatureRequestsResponse200 | None:
    """ List signature requests

     Newest first. Filter on top-level string metadata with metadata[key]=value.

    Args:
        limit (int | Unset):  Default: 10.
        starting_after (str | Unset):
        ending_before (str | Unset):
        status (ListSignatureRequestsStatus | Unset):
        createdgte (datetime.datetime | Unset):
        createdlte (datetime.datetime | Unset):
        updatedgte (datetime.datetime | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | ListSignatureRequestsResponse200
     """


    return sync_detailed(
        client=client,
limit=limit,
starting_after=starting_after,
ending_before=ending_before,
status=status,
createdgte=createdgte,
createdlte=createdlte,
updatedgte=updatedgte,

    ).parsed

async def asyncio_detailed(
    *,
    client: AuthenticatedClient | Client,
    limit: int | Unset = 10,
    starting_after: str | Unset = UNSET,
    ending_before: str | Unset = UNSET,
    status: ListSignatureRequestsStatus | Unset = UNSET,
    createdgte: datetime.datetime | Unset = UNSET,
    createdlte: datetime.datetime | Unset = UNSET,
    updatedgte: datetime.datetime | Unset = UNSET,

) -> Response[Error | ListSignatureRequestsResponse200]:
    """ List signature requests

     Newest first. Filter on top-level string metadata with metadata[key]=value.

    Args:
        limit (int | Unset):  Default: 10.
        starting_after (str | Unset):
        ending_before (str | Unset):
        status (ListSignatureRequestsStatus | Unset):
        createdgte (datetime.datetime | Unset):
        createdlte (datetime.datetime | Unset):
        updatedgte (datetime.datetime | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | ListSignatureRequestsResponse200]
     """


    kwargs = _get_kwargs(
        limit=limit,
starting_after=starting_after,
ending_before=ending_before,
status=status,
createdgte=createdgte,
createdlte=createdlte,
updatedgte=updatedgte,

    )

    response = await client.get_async_httpx_client().request(
        **kwargs
    )

    return _build_response(client=client, response=response)

async def asyncio(
    *,
    client: AuthenticatedClient | Client,
    limit: int | Unset = 10,
    starting_after: str | Unset = UNSET,
    ending_before: str | Unset = UNSET,
    status: ListSignatureRequestsStatus | Unset = UNSET,
    createdgte: datetime.datetime | Unset = UNSET,
    createdlte: datetime.datetime | Unset = UNSET,
    updatedgte: datetime.datetime | Unset = UNSET,

) -> Error | ListSignatureRequestsResponse200 | None:
    """ List signature requests

     Newest first. Filter on top-level string metadata with metadata[key]=value.

    Args:
        limit (int | Unset):  Default: 10.
        starting_after (str | Unset):
        ending_before (str | Unset):
        status (ListSignatureRequestsStatus | Unset):
        createdgte (datetime.datetime | Unset):
        createdlte (datetime.datetime | Unset):
        updatedgte (datetime.datetime | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | ListSignatureRequestsResponse200
     """


    return (await asyncio_detailed(
        client=client,
limit=limit,
starting_after=starting_after,
ending_before=ending_before,
status=status,
createdgte=createdgte,
createdlte=createdlte,
updatedgte=updatedgte,

    )).parsed
