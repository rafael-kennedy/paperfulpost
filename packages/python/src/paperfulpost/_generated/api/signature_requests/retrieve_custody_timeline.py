from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx2

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.custody_timeline import CustodyTimeline
from ...models.error import Error
from typing import cast



def _get_kwargs(
    id: str,

) -> dict[str, Any]:
    

    

    

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/v1/signature_requests/{id}/custody_events".format(id=quote(str(id), safe=""),),
    }


    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> CustodyTimeline | Error | None:
    if response.status_code == 200:
        response_200 = CustodyTimeline.from_dict(response.json())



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


def _build_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> Response[CustodyTimeline | Error]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Response[CustodyTimeline | Error]:
    """ Retrieve the custody timeline

     Every custody entry of the request, oldest first: what happened, when, who acted and in which staff
    role, and each correction beside the entry it corrects. Traceability accounts also get each entry's
    hash, the signed receipt once the request is final, and signed addenda for later entries.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[CustodyTimeline | Error]
     """


    kwargs = _get_kwargs(
        id=id,

    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)

def sync(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> CustodyTimeline | Error | None:
    """ Retrieve the custody timeline

     Every custody entry of the request, oldest first: what happened, when, who acted and in which staff
    role, and each correction beside the entry it corrects. Traceability accounts also get each entry's
    hash, the signed receipt once the request is final, and signed addenda for later entries.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        CustodyTimeline | Error
     """


    return sync_detailed(
        id=id,
client=client,

    ).parsed

async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Response[CustodyTimeline | Error]:
    """ Retrieve the custody timeline

     Every custody entry of the request, oldest first: what happened, when, who acted and in which staff
    role, and each correction beside the entry it corrects. Traceability accounts also get each entry's
    hash, the signed receipt once the request is final, and signed addenda for later entries.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[CustodyTimeline | Error]
     """


    kwargs = _get_kwargs(
        id=id,

    )

    response = await client.get_async_httpx_client().request(
        **kwargs
    )

    return _build_response(client=client, response=response)

async def asyncio(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> CustodyTimeline | Error | None:
    """ Retrieve the custody timeline

     Every custody entry of the request, oldest first: what happened, when, who acted and in which staff
    role, and each correction beside the entry it corrects. Traceability accounts also get each entry's
    hash, the signed receipt once the request is final, and signed addenda for later entries.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        CustodyTimeline | Error
     """


    return (await asyncio_detailed(
        id=id,
client=client,

    )).parsed
